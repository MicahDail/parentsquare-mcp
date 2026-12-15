/** High-level read-only ParentSquare operations used by the MCP tools. */
import { ParentSquareClient, BASE_URL } from "./http.js";
import * as P from "./parse.js";
import * as Q from "./graphql-ops.js";
import { parseIcs, filterEvents } from "./ics.js";
import * as R from "./resources.js";
import * as G from "./graphql-resources.js";
import { GetGroups } from "./graphql-groups.js";
import { classifyAudience, classifyEvent, norm, type StudentProfile, type ScopeContext } from "./students.js";
import {
  loadRoster,
  saveRoster,
  isStale,
  rosterCooldownMs,
  joinStudents,
  studentsForGroupId,
  rosterPath,
  type RosterEntry,
  type StudentRef,
  onlyCachedSchoolId,
} from "./roster.js";

export interface CalendarEvent {
  id: number | null;
  uid: string | null;
  source: "district" | "school" | "class" | "group";
  type: string | null;
  title: string;
  calendar: string | null;
  description: string | null;
  start: string | null;
  end: string | null;
  allDay: boolean | null;
  recurring: boolean | null;
  location: string | null;
  url: string | null;
  origin: string | null;
}

export class ParentSquareApi {
  private navCache: P.NavInfo | null = null;
  constructor(public client = new ParentSquareClient()) {}

  async nav(refresh = false): Promise<P.NavInfo> {
    if (this.navCache && !refresh) return this.navCache;
    // Reuse the GET / page fetched for the CSRF token if it is under a minute old (even for refresh=true:
    // it is current), so a cold roster build right after a GraphQL call does not fetch the nav twice.
    const cachedRoot = this.client.lastRootHtml && Date.now() - this.client.lastRootAt < 60_000 ? this.client.lastRootHtml : null;
    this.client.lastRootHtml = null;
    const html = cachedRoot ?? (await this.client.getHtml("/"));
    this.navCache = P.parseNav(html);
    return this.navCache;
  }

  async defaultSchoolId(schoolId?: number): Promise<number> {
    if (schoolId) return schoolId;
    if (process.env.PARENTSQUARE_SCHOOL_ID) return Number(process.env.PARENTSQUARE_SCHOOL_ID);
    const nav = await this.nav();
    if (nav.schools.length) return nav.schools[0].id;
    throw new Error("Could not determine school id; pass schoolId.");
  }

  async overview() {
    const nav = await this.nav(true);
    const ls = await this.listStudents(false, nav);
    return {
      user: nav.user,
      schools: nav.schools,
      students: ls.students.map((s) => ({ ...s, school: s.school.name })),
      classesAndGroups: nav.sections,
    };
  }

  // ---------- students ----------

  // ---------- roster (class/group -> child mapping, cached on disk) ----------

  /** Per-tool-call guard: set by beginCall(); at most one roster refresh per call. */
  private refreshedThisCall = false;
  /** In-process memory of roster entries (disk is the source of truth across restarts). */
  private rosterMemo = new Map<string, RosterEntry>();

  beginCall() {
    this.refreshedThisCall = false;
  }

  private memoKey(schoolId: number) {
    return String(schoolId);
  }

  private getCached(schoolId: number): RosterEntry | null {
    const m = this.rosterMemo.get(this.memoKey(schoolId));
    if (m) return m;
    const e = loadRoster(null, schoolId);
    if (e) this.rosterMemo.set(this.memoKey(schoolId), e);
    return e;
  }

  private putCached(e: RosterEntry) {
    this.rosterMemo.set(this.memoKey(e.schoolId), e);
    saveRoster(e);
  }

  private groupsFrom(d: any): StudentProfile["groups"] {
    return (d?.groupsIndex?.list?.categorizedGroups || []).flatMap((c: any) =>
      (c.groups || []).map((g: any) => ({ id: Number(g.id), name: g.name, category: g.category ?? c.name ?? null })),
    );
  }

  /**
   * (Re)build roster parts.
   * classes: nav (from `navHtml` when the caller already has a page, else GET /) + each student's dashboard.
   * groups: per-student GetGroups.
   */
  private async buildRoster(
    schoolId: number,
    parts: { classes: boolean; groups: boolean },
    navHtml?: string,
  ): Promise<RosterEntry> {
    const prev = this.getCached(schoolId);
    let nav: P.NavInfo;
    if (navHtml) nav = P.parseNav(navHtml);
    else if (this.navCache && !parts.classes) nav = this.navCache;
    else if (this.navCache) nav = this.navCache;
    else nav = await this.nav(parts.classes);
    const now = new Date().toISOString();
    const students: StudentProfile[] = [];
    for (const st of nav.students) {
      const old = prev?.students.find((x) => x.id === st.id);
      const notes: string[] = [];
      const school =
        nav.schools.find((sc) => sc.name && st.school && norm(sc.name) === norm(st.school)) ??
        (nav.schools.length === 1 ? nav.schools[0] : null) ??
        (prev ? { id: prev.schoolId, name: prev.schoolName } : null);
      let classes = old?.classes ?? [];
      let externalId = old?.studentExternalId ?? null;
      if (parts.classes || !old) {
        try {
          const dash = P.parseStudentDashboard(await this.client.getHtml(`/students/${st.id}/dashboard`));
          externalId = dash.studentExternalId ?? null;
          classes = dash.classes.map((c) => {
            const sec = nav.sections.find((x) => x.type === "section" && norm(x.name) === norm(c.name));
            if (!sec) notes.push(`No section id found for class "${c.name}" in the navigation`);
            return { id: sec?.id ?? null, name: c.name, teachers: c.teachers.map((t) => t.name) };
          });
        } catch (e: any) {
          notes.push(`dashboard unavailable: ${String(e?.message || e)}`);
        }
      }
      let groups = old?.groups ?? [];
      if (parts.groups || !old) {
        try {
          const d = await this.client.graphql<any>("GetGroups", GetGroups, {
            institute: { id: schoolId, type: "school" },
            studentId: String(st.id),
          });
          groups = this.groupsFrom(d);
        } catch (e: any) {
          notes.push(`groups unavailable: ${String(e?.message || e)}`);
        }
      }
      students.push({
        id: st.id,
        name: st.name,
        firstName: st.name.split(/\s+/)[0] || st.name,
        grade: st.grade,
        school: { id: school?.id ?? schoolId, name: school?.name ?? st.school ?? prev?.schoolName ?? null },
        dashboardUrl: st.dashboardUrl,
        studentExternalId: externalId,
        classes,
        groups,
        ...(notes.length ? { notes } : {}),
      });
    }
    const entry: RosterEntry = {
      userId: nav.user.id ?? prev?.userId ?? null,
      schoolId,
      schoolName: nav.schools.find((x) => x.id === schoolId)?.name ?? prev?.schoolName ?? null,
      fetchedAt: parts.classes && parts.groups ? now : (prev?.fetchedAt ?? now),
      classesFetchedAt: parts.classes || !prev ? now : prev.classesFetchedAt,
      groupsFetchedAt: parts.groups || !prev ? now : prev.groupsFetchedAt,
      students,
      accountGroups: prev?.accountGroups,
      unknownChecked: prev?.unknownChecked ?? {},
    };
    this.putCached(entry);
    return entry;
  }

  /**
   * Roster for tagging. Cold start or max-age expiry -> full rebuild. `navHtml` lets a list page supply the nav.
   */
  async roster(schoolId: number, navHtml?: string): Promise<RosterEntry> {
    const e = this.getCached(schoolId);
    if (e && !isStale(e)) return e;
    this.refreshedThisCall = true;
    return this.buildRoster(schoolId, { classes: true, groups: true }, navHtml);
  }

  /**
   * Refresh the roster once for unknown class/group labels, unless this call already refreshed or the same
   * unknown was checked within the cooldown. Returns the (possibly updated) roster.
   */
  private async refreshForUnknown(entry: RosterEntry, unknown: string[], navHtml?: string): Promise<RosterEntry> {
    if (!unknown.length || this.refreshedThisCall) return entry;
    const now = Date.now();
    const due = unknown.filter((k) => {
      const t = entry.unknownChecked[k];
      return !t || now - Date.parse(t) > rosterCooldownMs();
    });
    if (!due.length) return entry;
    this.refreshedThisCall = true;
    const parts = {
      classes: due.some((k) => k.startsWith("class:")),
      groups: due.some((k) => k.startsWith("group:") || k.startsWith("group#")),
    };
    if (!parts.classes && !parts.groups) parts.classes = parts.groups = true;
    let updated = await this.buildRoster(entry.schoolId, parts, navHtml);
    const stamp = new Date().toISOString();
    for (const k of due) updated.unknownChecked[k] = stamp;
    this.putCached(updated);
    return updated;
  }

  /** Scope context for classification: page nav when available, plus roster class/group names. */
  private scopeContextWithRoster(entry: RosterEntry, pageCtx?: ScopeContext): ScopeContext {
    const classes = [...(pageCtx?.classes ?? [])];
    const groups = [...(pageCtx?.groups ?? [])];
    for (const st of entry.students) {
      for (const c of st.classes) if (!classes.some((x) => norm(x.name) === norm(c.name))) classes.push({ id: c.id, name: c.name });
      for (const g of st.groups) if (!groups.some((x) => x.id === g.id)) groups.push({ id: g.id, name: g.name });
    }
    for (const g of entry.accountGroups ?? []) if (!groups.some((x) => x.id === g.id)) groups.push({ id: g.id, name: g.name });
    const schoolNames = [...(pageCtx?.schoolNames ?? [])];
    if (entry.schoolName && !schoolNames.some((n) => norm(n) === norm(entry.schoolName))) schoolNames.push(entry.schoolName);
    return { schoolNames, classes, groups };
  }

  /**
   * Tag items with scope + students. `classify` returns scope labels for an item.
   * Unknown class/group labels trigger at most one roster refresh per tool call (with cooldown).
   */
  async tagItems<T>(
    schoolId: number,
    items: T[],
    classify: (item: T, ctx: ScopeContext) => { scope: string; scopes: string[] },
    pageCtx?: ScopeContext,
    navHtml?: string,
  ): Promise<(T & { scope: string; scopes: string[]; students: StudentRef[] })[]> {
    let entry = await this.roster(schoolId, navHtml);
    const run = (e: RosterEntry) => {
      const ctx = this.scopeContextWithRoster(e, pageCtx);
      return items.map((it) => {
        const sc = classify(it, ctx);
        const j = joinStudents(sc.scopes, e);
        return { ...it, ...sc, students: j.students, _unmatched: j.unmatched };
      });
    };
    let tagged = run(entry);
    // Only labels that left an item with no children are "unknown" (a grade-wide post listing other
    // homerooms still matches the child's own homeroom, so it does not trigger a refresh).
    const unknown = [...new Set(tagged.filter((t) => t.students.length === 0).flatMap((t) => t._unmatched))];
    if (unknown.length) {
      const before = entry;
      entry = await this.refreshForUnknown(entry, unknown, navHtml);
      if (entry !== before) tagged = run(entry);
    }
    return tagged.map(({ _unmatched, ...rest }) => rest) as any;
  }

  /**
   * Students on the account with their classes and groups, from the roster cache.
   * refresh=true forces a rebuild (dashboards + per-student groups).
   */
  async listStudents(refresh = false, navHint?: P.NavInfo) {
    const schoolId = navHint?.schools[0]?.id ?? onlyCachedSchoolId() ?? (await this.defaultSchoolId());
    let entry = this.getCached(schoolId);
    let source: "cache" | "rebuilt" = "cache";
    if (!entry || refresh || isStale(entry)) {
      entry = await this.buildRoster(schoolId, { classes: true, groups: true });
      source = "rebuilt";
    }
    return {
      count: entry.students.length,
      students: entry.students,
      roster: {
        source,
        fetchedAt: entry.fetchedAt,
        classesFetchedAt: entry.classesFetchedAt,
        groupsFetchedAt: entry.groupsFetchedAt,
        cacheFile: rosterPath(),
      },
    };
  }

  /** All groups on the account (unfiltered GetGroups, one call), joined to children via the roster. */
  async listGroups(schoolIdArg?: number) {
    const schoolId = await this.defaultSchoolId(schoolIdArg);
    const d = await this.client.graphql<any>("GetGroups", GetGroups, { institute: { id: schoolId, type: "school" } });
    const groups = this.groupsFrom(d);
    let entry = await this.roster(schoolId);
    const unknown = groups.filter((g) => !entry.students.some((st) => st.groups.some((x) => x.id === g.id))).map((g) => `group#${g.id}`);
    if (unknown.length) entry = await this.refreshForUnknown(entry, unknown);
    entry.accountGroups = groups.map((g) => ({ id: g.id, name: g.name }));
    this.putCached(entry);
    const out = groups.map((g) => ({
      id: g.id,
      name: g.name,
      category: g.category,
      scope: `group:${g.name}`,
      students: studentsForGroupId(g.id, entry),
      feedsUrl: `${BASE_URL}/groups/${g.id}/feeds`,
    }));
    return { schoolId, count: out.length, groups: out };
  }

  /**
   * Scope context from the navigation menu embedded in the same HTML page (school name, "My Classes" and
   * "My Groups" links). Adds no HTTP requests.
   */
  scopeContextFromHtml(html: string): ScopeContext {
    const nav = P.parseNav(html);
    return {
      schoolNames: nav.schools.map((x) => x.name || "").filter(Boolean),
      classes: nav.sections.filter((x) => x.type === "section").map((x) => ({ id: x.id, name: x.name })),
      groups: nav.sections.filter((x) => x.type === "group").map((x) => ({ id: x.id, name: x.name })),
    };
  }

  feedPath(scope: { schoolId: number; sectionId?: number; groupId?: number }) {
    if (scope.sectionId) return `/sections/${scope.sectionId}/feeds`;
    if (scope.groupId) return `/groups/${scope.groupId}/feeds`;
    return `/schools/${scope.schoolId}/feeds`;
  }

  async listPosts(opts: { schoolId?: number; sectionId?: number; groupId?: number; page?: number; includeText?: boolean }) {
    const schoolId = await this.defaultSchoolId(opts.schoolId);
    const page = opts.page ?? 1;
    const path = this.feedPath({ schoolId, sectionId: opts.sectionId, groupId: opts.groupId });
    const html = await this.client.getHtml(`${path}?page=${page}`);
    const { posts, pagination } = P.parseFeedList(html);
    const ctx = this.scopeContextFromHtml(html);
    const tagged = await this.tagItems(schoolId, posts, (p, c) => classifyAudience(p.audience, c), ctx, html);
    return {
      path,
      page,
      nextPage: pagination.nextPage,
      lastPage: pagination.lastPage,
      count: tagged.length,
      posts: tagged.map((p) => ({ ...p, text: opts.includeText === false ? undefined : p.text })),
    };
  }

  async getPost(feedId: number, schoolIdArg?: number) {
    const html = await this.client.getHtml(`/feeds/${feedId}`);
    const d = P.parseFeedDetail(html, feedId);
    const schoolId = await this.defaultSchoolId(schoolIdArg);
    const [tagged] = await this.tagItems(schoolId, [d], (x, c) => classifyAudience(x.audience, c), undefined, undefined);
    return tagged;
  }

  // ---------- messages (GraphQL) ----------

  async listThreads(opts: { schoolId?: number; page?: number; pageSize?: number }) {
    const schoolId = await this.defaultSchoolId(opts.schoolId);
    const data = await this.client.graphql<any>("DirectMessageThreadList", Q.DirectMessageThreadList, {
      institute: { id: schoolId, type: "school" },
      page: opts.page ?? 1,
      pageSize: opts.pageSize ?? 15,
    });
    const l = data.directMessageThreadList || {};
    return {
      schoolId,
      currentPage: l.currentPage,
      hasNextPage: l.hasNextPage,
      count: (l.threads || []).length,
      threads: (l.threads || []).map((t: any) => ({
        threadId: t.id,
        chatThreadId: t.chatThreadId,
        title: t.name || t.title,
        isGroupChat: t.isGroupChat,
        isPrivate: t.isPrivate,
        isRead: t.isRead,
        lastMessageAt: t.lastMessageAt,
        lastMessagePreview: t.lastMessagePreview,
        lastMessageAuthorId: t.lastMessageAuthorId,
        lastMessageHasAttachment: t.lastMessageHasAttachment,
        messagesCount: t.messagesCount,
        participantsCount: t.participantsCount,
      })),
    };
  }

  async unreadCount(schoolId?: number) {
    const id = await this.defaultSchoolId(schoolId);
    const data = await this.client.graphql<any>("DirectMessageUnreadCount", Q.DirectMessageUnreadCount, {
      institute: { id, type: "school" },
    });
    return data.directMessageUnreadCount?.count ?? null;
  }

  async getThread(opts: { chatThreadId: number; schoolId?: number; messagesPerPage?: number; beforeCursor?: string }) {
    const schoolId = await this.defaultSchoolId(opts.schoolId);
    const institute = { id: schoolId, type: "school" };
    const details = (
      await this.client.graphql<any>("DirectMessageThreadDetails", Q.DirectMessageThreadDetails, {
        institute,
        chatThreadId: opts.chatThreadId,
      })
    ).directMessageThreadDetails;
    const msgs = (
      await this.client.graphql<any>("DirectMessageThreadMessages", Q.DirectMessageThreadMessages, {
        institute,
        chatThreadId: opts.chatThreadId,
        messagesPerPage: opts.messagesPerPage ?? 25,
        ...(opts.beforeCursor ? { messagesBeforeCursor: opts.beforeCursor } : {}),
      })
    ).directMessageThreadMessages;
    const messages = (msgs?.messages || [])
      .map((m: any) => ({
        id: m.id,
        authorId: m.authorId,
        author: m.authorName,
        isCurrentUser: m.isCurrentUser,
        sentAt: m.sentAt,
        body: m.body,
        translatedBody: m.translatedBody || undefined,
        isRedacted: m.isRedacted,
        attachments: (m.attachments || []).map((a: any) => ({
          id: a.id,
          fileName: a.fileName,
          contentType: a.contentType,
          downloadUrl: a.downloadUrl || a.fileUrl,
        })),
        reactions: (m.reactions || []).map((r: any) => ({ emoji: r.emoji, count: r.count })),
      }))
      .sort((a: any, b: any) => String(a.sentAt).localeCompare(String(b.sentAt)));
    return {
      chatThreadId: opts.chatThreadId,
      title: details?.name || details?.title || null,
      isGroupChat: details?.isGroupChat,
      createdAt: details?.threadCreatedAt,
      messagesCount: details?.messagesCount,
      participants: (details?.participants || []).map((p: any) => ({
        userId: p.userId,
        name: p.fullName,
        role: p.roleLabel,
        children: (p.children || []).map((c: any) => c.fullName),
      })),
      hasOlderMessages: msgs?.hasOlderMessages ?? false,
      olderMessagesCursor: msgs?.oldestMessageCursor ?? null,
      messages,
    };
  }

  async searchMessages(opts: { query: string; schoolId?: number; page?: number; pageSize?: number }) {
    const schoolId = await this.defaultSchoolId(opts.schoolId);
    const data = await this.client.graphql<any>("DirectMessageSearchMessages", Q.DirectMessageSearchMessages, {
      institute: { id: schoolId, type: "school" },
      query: opts.query,
      page: opts.page ?? 1,
      pageSize: opts.pageSize ?? 15,
    });
    const r = data.directMessageSearchMessages || {};
    return {
      totalCount: r.totalCount,
      currentPage: r.currentPage,
      hasNextPage: r.hasNextPage,
      hits: (r.hits || []).map((h: any) => ({
        messageId: h.messageId,
        chatThreadId: h.chatThreadId,
        threadTitle: h.threadTitle || h.name,
        author: h.authorName,
        sentAt: h.sentAt,
        preview: h.preview,
        attachmentNames: h.attachmentNames,
      })),
    };
  }

  // ---------- notices ----------

  async listNotices(schoolId?: number) {
    const id = await this.defaultSchoolId(schoolId);
    const html = await this.client.getHtml(`/schools/${id}/notices?html=true`);
    const r = P.parseNotices(html);
    return { schoolId: id, url: `${BASE_URL}/schools/${id}/notices?html=true`, count: r.notices.length, ...r };
  }

  // ---------- attendance ----------

  async getAttendance(opts: { schoolId?: number; limit?: number; cursor?: string }) {
    const schoolId = await this.defaultSchoolId(opts.schoolId);
    const institute = { id: schoolId, type: "school" };
    const students = (
      await this.client.graphql<any>(
        "parentAbsenceReportingReportableStudentList",
        Q.parentAbsenceReportingReportableStudentList,
        { institute },
      )
    ).parentAbsenceReportingReportableStudentList?.students;
    const reasons = (
      await this.client.graphql<any>(
        "parentAbsenceReportingAbsenceReasonOptions",
        Q.parentAbsenceReportingAbsenceReasonOptions,
        { institute },
      )
    ).parentAbsenceReportingAbsenceReasonOptions;
    const vars: any = { institute, limit: opts.limit ?? 50 };
    if (opts.cursor) vars.cursor = opts.cursor;
    const list = (
      await this.client.graphql<any>(
        "parentAbsenceReportingAbsenceReportListView",
        Q.parentAbsenceReportingAbsenceReportListView,
        vars,
      )
    ).parentAbsenceReportingAbsenceReportListView;
    const reasonLabel = new Map((reasons || []).map((r: any) => [r.value, r.label]));
    return {
      schoolId,
      students: students || [],
      reasonOptions: reasons || [],
      hasNextPage: list?.hasNextPage ?? false,
      nextCursor: list?.nextCursor ?? null,
      count: (list?.reports || []).length,
      absenceReports: (list?.reports || []).map((r: any) => ({
        uuid: r.uuid,
        students: r.student?.studentId ? [{ id: r.student.studentId, name: r.student.fullName ?? null }] : [],
        studentId: r.student?.studentId,
        student: r.student?.fullName,
        startDate: r.absenceStartDate,
        endDate: r.absenceEndDate,
        reason: r.reason,
        reasonLabel: reasonLabel.get(r.reason) || r.reason,
        message: r.message,
        reportedBy: r.createdByFullName,
        spans: r.spans,
        attachments: (r.attachments || []).map((a: any) => ({
          fileName: a.fileName,
          contentType: a.contentType,
          fileSize: a.fileSize,
          downloadUrl: a.downloadUrl,
        })),
      })),
    };
  }

  // ---------- calendar ----------

  async listEvents(opts: { schoolId?: number; start?: string; end?: string; timeZone?: string }) {
    const schoolId = await this.defaultSchoolId(opts.schoolId);
    const tz = opts.timeZone || process.env.PARENTSQUARE_TIMEZONE || "America/Chicago";
    const today = new Date();
    const start = opts.start || isoDate(today);
    const end = opts.end || isoDate(new Date(today.getTime() + 30 * 86400000));
    const offset = tzOffset(start, tz);
    const q = `start=${encodeURIComponent(`${start}T00:00:00${offset}`)}&end=${encodeURIComponent(`${end}T00:00:00${offset}`)}&timeZone=${encodeURIComponent(tz)}`;
    const events: CalendarEvent[] = [];
    const errors: Record<string, string> = {};
    for (const src of ["district", "school", "class", "group"] as const) {
      try {
        const arr = await this.client.getJson<any[]>(`/schools/${schoolId}/${src}-events?${q}`);
        for (const e of arr || []) {
          events.push({
            id: e.id ?? null,
            uid: e.uid ?? null,
            source: src,
            type: e.type ?? null,
            title: e.title,
            calendar: e.summary ?? null,
            description: (e.description || "").trim() || null,
            start: e.start ?? e.starts_at ?? null,
            end: e.end ?? e.ends_at ?? null,
            allDay: e.allDay ?? e.all_day ?? null,
            recurring: e.recurring ?? null,
            location: e.location ?? null,
            url: e.url ? (e.url.startsWith("/") ? BASE_URL + e.url : e.url) : null,
            origin: e.origin ?? null,
          });
        }
      } catch (err: any) {
        errors[src] = String(err?.message || err);
      }
    }
    const scoped = (await this.tagItems(schoolId, events, (e) => classifyEvent(e.source, e.calendar))).sort((a, b) =>
      String(a.start).localeCompare(String(b.start)),
    );
    return {
      schoolId,
      start,
      end,
      timeZone: tz,
      count: scoped.length,
      events: scoped,
      note: "All-day end dates follow FullCalendar semantics (exclusive). District events come from linked calendars (e.g. Google) and use uid instead of id.",
      ...(Object.keys(errors).length ? { errors } : {}),
    };
  }

  // ---------- sign-ups ----------

  async listSignups(schoolId?: number) {
    const id = await this.defaultSchoolId(schoolId);
    const html = await this.client.getHtml(`/schools/${id}/sign_ups`);
    const ctx = this.scopeContextFromHtml(html);
    const signups = await this.tagItems(id, P.parseSignupIndex(html), (x, c) => classifyAudience(x.audience, c), ctx, html);
    const note =
      "`summary` is ParentSquare's own badge text and is inconsistent: it shows filled units / requested units when they match (e.g. 53/53) but filled units / item count otherwise (e.g. 74/11). Use `counts` (items, itemsFilled, itemsOpen, filledUnits, openUnits, requestedUnits) computed from the item rows.";
    return { schoolId: id, count: signups.length, note, signups };
  }

  async getSignup(feedId: number) {
    const d = await this.getPost(feedId);
    return {
      id: d.id,
      scope: d.scope,
      scopes: d.scopes,
      students: d.students,
      title: d.title,
      url: d.url,
      author: d.author,
      publishedAt: d.publishedAt,
      audience: d.audience,
      summary: d.signupSummary,
      text: d.text,
      attachments: d.attachments,
      signup: d.signup,
    };
  }

  // ---------- photos / files ----------

  async listMedia(kind: "photos" | "files" | "videos", opts: { schoolId?: number; sectionId?: number; groupId?: number; page?: number }) {
    const schoolId = await this.defaultSchoolId(opts.schoolId);
    const base = opts.sectionId
      ? `/sections/${opts.sectionId}/feeds`
      : opts.groupId
        ? `/groups/${opts.groupId}/feeds`
        : `/schools/${schoolId}/feeds`;
    const page = opts.page ?? 1;
    const html = await this.client.getHtml(`${base}/${kind}?page=${page}`);
    const { items, pagination } = P.parseMediaIndex(html);
    const ctx = this.scopeContextFromHtml(html);
    return {
      kind,
      page,
      nextPage: pagination.nextPage,
      lastPage: pagination.lastPage,
      count: items.length,
      note: "Media URLs on media.parentsquare.com are signed and expire; downloadUrl goes through ParentSquare and needs the session.",
      items: await this.tagItems(schoolId, items, (it, c) => classifyAudience(it.audience, c), ctx, html),
    };
  }

  // ---------- directory ----------

  // ---------- calendar ICS feed ----------

  /**
   * GET /schools/{schoolId}/calendars.ics (login-only iCalendar download linked from the calendar page).
   */
  async getCalendarIcs(opts: { schoolId?: number; start?: string; end?: string; format?: "events" | "raw" }) {
    const schoolId = await this.defaultSchoolId(opts.schoolId);
    const path = `/schools/${schoolId}/calendars.ics`;
    const r = await this.client.request("GET", path, { accept: "text/calendar, text/html;q=0.9, */*;q=0.8" });
    if (!/BEGIN:VCALENDAR/.test(r.body)) throw new Error(`Expected an iCalendar feed from ${path} but got ${r.contentType}`);
    const parsed = parseIcs(r.body);
    const all = parsed.events;
    const starts = all.map((e) => e.start?.slice(0, 10)).filter((x): x is string => !!x).sort();
    const coverage = { firstStart: starts[0] ?? null, lastStart: starts[starts.length - 1] ?? null, totalEvents: all.length };
    if (opts.format === "raw") {
      const MAX = 200_000;
      const truncated = r.body.length > MAX;
      return {
        schoolId,
        url: BASE_URL + path,
        contentType: r.contentType,
        bytes: Buffer.byteLength(r.body),
        coverage,
        truncated,
        ...(truncated ? { note: `ICS truncated to ${MAX} characters` } : {}),
        ics: truncated ? r.body.slice(0, MAX) : r.body,
      };
    }
    const events = filterEvents(all, opts.start, opts.end)
      .map((e) => ({
        ...e,
        url: e.url ?? (e.feedId ? `${BASE_URL}/feeds/${e.feedId}` : null),
      }))
      .sort((a, b) => String(a.start).localeCompare(String(b.start)));
    return {
      schoolId,
      url: BASE_URL + path,
      timeZone: parsed.timeZone,
      coverage,
      filter: { start: opts.start ?? null, end: opts.end ?? null },
      count: events.length,
      note: "All-day events: `end` is the raw DTEND (exclusive per iCalendar; ParentSquare often sets it equal to DTSTART), `endDateInclusive` is the last day. feedId (from UID '<id>@parentsquare.com') can be passed to get_event. The feed has no class/audience field, so events carry no scope label; use list_events for per-calendar scope.",
      events,
    };
  }

  async getDirectory(schoolId?: number) {
    const id = await this.defaultSchoolId(schoolId);
    const d = await this.client.getJson<any>(`/api/v2/schools/${id}/directory`, "application/vnd.api+json");
    const inc: any[] = d.included || [];
    const inst = inc.find((x) => x.type === "institute")?.attributes;
    return {
      schoolId: id,
      school: inst
        ? { name: inst.name, district: inst.district_name, timeZone: inst.time_zone_identifier, address: inst.address }
        : null,
      hidden: d.data?.attributes?.hidden ?? null,
      staffCount: d.data?.attributes?.staff_count ?? null,
      departments: inc
        .filter((x) => x.type === "department")
        .map((x) => ({ id: x.attributes.id, name: x.attributes.name })),
      staff: inc
        .filter((x) => x.type === "staff")
        .map((x) => ({
          id: Number(x.attributes.id),
          name: `${x.attributes.first_name ?? ""} ${x.attributes.last_name ?? ""}`.trim(),
          role: x.attributes.role ?? null,
          title: x.attributes.user_title ?? null,
        })),
    };
  }

  // ---------- links ----------

  /**
   * Links page. Default: the school Links page (one request), which also lists the class/group Links pages in its
   * dropdown. includeClassesAndGroups fetches each of those pages too.
   */
  async listLinks(opts: { schoolId?: number; sectionId?: number; groupId?: number; includeClassesAndGroups?: boolean }) {
    const schoolId = await this.defaultSchoolId(opts.schoolId);
    const pages: { scope: { type: "school" | "section" | "group"; id: number; name: string | null }; path: string }[] = [];
    if (opts.sectionId) pages.push({ scope: { type: "section", id: opts.sectionId, name: null }, path: "/sections/" + opts.sectionId + "/links" });
    else if (opts.groupId) pages.push({ scope: { type: "group", id: opts.groupId, name: null }, path: "/groups/" + opts.groupId + "/links" });
    else pages.push({ scope: { type: "school", id: schoolId, name: null }, path: "/schools/" + schoolId + "/links" });
    const first = await this.client.getHtml(pages[0].path);
    const parsedFirst = R.parseLinks(first);
    const available = parsedFirst.scopes;
    if (opts.includeClassesAndGroups && !opts.sectionId && !opts.groupId) {
      for (const s of available) pages.push({ scope: s, path: "/" + (s.type === "section" ? "sections" : "groups") + "/" + s.id + "/links" });
    }
    const entry = await this.roster(schoolId, first);
    const links: any[] = [];
    const scopes: any[] = [];
    for (let i = 0; i < pages.length; i++) {
      const pg = pages[i];
      const parsed = i === 0 ? parsedFirst : R.parseLinks(await this.client.getHtml(pg.path));
      let name = pg.scope.name;
      if (!name && pg.scope.type === "section") name = entry.students.flatMap((st) => st.classes).find((c) => c.id === pg.scope.id)?.name ?? null;
      if (!name && pg.scope.type === "group")
        name =
          entry.students.flatMap((st) => st.groups).find((g) => g.id === pg.scope.id)?.name ??
          (entry.accountGroups ?? []).find((g) => g.id === pg.scope.id)?.name ??
          null;
      let students: StudentRef[];
      let scopeLabel: string;
      if (pg.scope.type === "school") {
        students = entry.students.map((st) => ({ id: st.id, name: st.name }));
        scopeLabel = "school";
      } else if (pg.scope.type === "section") {
        students = entry.students.filter((st) => st.classes.some((c) => c.id === pg.scope.id)).map((st) => ({ id: st.id, name: st.name }));
        scopeLabel = "class:" + (name ?? pg.scope.id);
      } else {
        students = studentsForGroupId(pg.scope.id, entry);
        scopeLabel = "group:" + (name ?? pg.scope.id);
      }
      scopes.push({ ...pg.scope, name, count: parsed.links.length, ...(parsed.empty ? { note: parsed.empty } : {}) });
      for (const l of parsed.links) {
        // A row on the school page can still be marked as a class/group link by its icon.
        let rowStudents = students;
        let rowScope = scopeLabel;
        if (pg.scope.type === "school" && l.owner && (l.level === "class" || l.level === "group")) {
          const j = joinStudents([l.level + ":" + l.owner], entry);
          if (j.students.length) {
            rowStudents = j.students;
            rowScope = l.level + ":" + l.owner;
          }
        }
        links.push({ ...l, page: pg.scope.type, pageId: pg.scope.id, scope: rowScope, students: rowStudents });
      }
    }
    return {
      schoolId,
      count: links.length,
      scopes,
      ...(opts.sectionId || opts.groupId || opts.includeClassesAndGroups
        ? {}
        : { classAndGroupLinkPages: available.map((s) => ({ ...s, hint: "pass includeClassesAndGroups=true, or sectionId/groupId" })) }),
      links,
    };
  }

  // ---------- documents (secure documents) ----------

  /** Documents page (/schools/:id/secure_documents), GraphQL ParentSecureDocumentsView. Metadata and URLs only. */
  async listDocuments(opts: {
    schoolId?: number;
    status?: "all" | "pending" | "signed";
    language?: string;
    includeBody?: boolean;
    limit?: number;
    offset?: number;
  }) {
    const schoolId = await this.defaultSchoolId(opts.schoolId);
    const d = await this.client.graphql<any>("ParentSecureDocumentsView", G.ParentSecureDocumentsView, { input: { language: opts.language || "en" } });
    const v = d?.parentSecureDocumentsView ?? {};
    const entry = await this.roster(schoolId);
    let docs: R.SecureDocument[] = (v.documents || []).map((x: any) => R.shapeSecureDocument(x, !!opts.includeBody));
    const total = docs.length;
    if (opts.schoolId) docs = docs.filter((x) => x.institute.id === null || x.institute.type !== "school" || x.institute.id === schoolId);
    const pending = (x: R.SecureDocument) => !!x.signatureRequired && !x.signed;
    const counts = { total, pendingSignature: docs.filter(pending).length, signed: docs.filter((x) => x.signed).length };
    if (opts.status === "pending") docs = docs.filter(pending);
    if (opts.status === "signed") docs = docs.filter((x) => x.signed);
    const matched = docs.length;
    const offset = Math.max(0, opts.offset ?? 0);
    const limit = Math.max(1, Math.min(opts.limit ?? 50, 200));
    const pageDocs = docs.slice(offset, offset + limit);
    const withStudents = pageDocs.map((x) => {
      const st = x.studentId !== null ? entry.students.find((s) => s.id === x.studentId) : undefined;
      const students = st
        ? [{ id: st.id, name: st.name }]
        : x.studentId !== null
          ? [{ id: x.studentId, name: x.studentName }]
          : x.studentName
            ? entry.students.filter((s) => norm(s.name) === norm(x.studentName!)).map((s) => ({ id: s.id, name: s.name }))
            : entry.students.map((s) => ({ id: s.id, name: s.name }));
      return { ...x, students };
    });
    return {
      schoolId,
      count: withStudents.length,
      matched,
      offset,
      nextOffset: offset + limit < matched ? offset + limit : null,
      counts,
      filters: {
        institutes: v.instituteFilterOptions || [],
        students: v.studentFilterOptions || [],
      },
      note:
        total === 0
          ? 'No documents on this account (the Documents page shows "No documents found." when empty).'
          : "Metadata and links only; file contents are not downloaded. viewUrl / reviewAndSignUrl open in a signed-in browser. Nothing is signed by this server.",
      documents: withStudents,
    };
  }

  // ---------- Attendance Plus (school-recorded attendance) ----------

  /**
   * Attendance Plus per student (/schools/:sid/attendance_plus/students/:uuid), parent view.
   * Per student: school-year list (1) + profile summary (1) + day history (1) + day/period history (1).
   */
  async getAttendancePlus(opts: { schoolId?: number; schoolYearId?: number; includeHistory?: boolean }) {
    const schoolId = await this.defaultSchoolId(opts.schoolId);
    const institute = { id: schoolId, type: "school" };
    const entry = await this.roster(schoolId);
    const targets: { id: number; name: string | null }[] = entry.students.map((s) => ({ id: s.id, name: s.name }));
    const students: any[] = [];
    for (const st of targets) {
      const years: any[] =
        (await this.client.graphql<any>("attendancePlusSchoolYearList", G.AttendancePlusSchoolYearList, { institute, studentId: st.id }))
          .attendancePlusSchoolYearList || [];
      const year = opts.schoolYearId
        ? (years.find((y) => Number(y.id) === opts.schoolYearId) ?? { id: opts.schoolYearId, name: null })
        : (years.find((y) => y.active) ?? years[0]);
      if (!year) {
        students.push({ studentId: st.id, name: st.name, schoolYears: [], note: "No Attendance Plus school year available for this student." });
        continue;
      }
      const vars = { institute, studentId: st.id, schoolYearId: Number(year.id) };
      const prof =
        (await this.client.graphql<any>("AttendancePlusStudentProfile", G.AttendancePlusStudentProfile, vars)).attendancePlusStudentProfile || {};
      let history: any[] | undefined;
      if (opts.includeHistory !== false) {
        const day = (await this.client.graphql<any>("attendancePlusStudentAttendanceCalendar", G.AttendancePlusStudentDayHistory, vars))
          .attendanceIngestionStudentAbsenceHistory;
        const rows = (await this.client.graphql<any>("attendancePlusStudentAbsenceHistory", G.AttendancePlusStudentAbsenceHistory, vars))
          .attendancePlusStudentAbsenceHistory;
        history = R.groupAbsenceRows(rows || [], day || []);
      }
      students.push({
        studentId: prof.studentId ?? st.id,
        name: prof.studentName ?? st.name,
        grade: prof.grade ?? null,
        schoolYear: { id: Number(year.id), name: year.name ?? null, startDate: year.startDate ?? null, endDate: year.endDate ?? null },
        schoolYears: years.map((y) => ({ id: Number(y.id), name: y.name, active: !!y.active, startDate: y.startDate, endDate: y.endDate })),
        summary: {
          daysEnrolled: prof.daysEnrolled ?? null,
          daysAbsent: prof.daysAbsent ?? null,
          excusedAbsences: prof.excusedAbsences ?? null,
          unexcusedAbsences: prof.unexcusedAbsences ?? null,
          daysTardy: prof.totalDaysTardy ?? null,
          periodsTardy: prof.totalPeriodsTardy ?? null,
          attendanceRate: prof.attendanceRate ?? null,
          longestStreak: prof.longestStreak ?? null,
          mostMissedDaysOfWeek: prof.mostMissedDaysOfWeek ?? [],
        },
        ...(history ? { absenceDays: history.length, history } : {}),
      });
    }
    return {
      schoolId,
      count: students.length,
      note: "School-recorded attendance from Attendance Plus (SIS data). parentsquare_get_attendance lists absences the parent reported instead.",
      students,
    };
  }

}

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

/** UTC offset like "-06:00" for a date in a time zone. */
function tzOffset(date: string, tz: string): string {
  try {
    const d = new Date(`${date}T12:00:00Z`);
    const s = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" })
      .formatToParts(d)
      .find((p) => p.type === "timeZoneName")?.value;
    const m = s?.match(/GMT([+-]\d{2}:\d{2})/);
    return m ? m[1] : "+00:00";
  } catch {
    return "+00:00";
  }
}
