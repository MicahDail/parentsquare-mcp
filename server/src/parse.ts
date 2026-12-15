/**
 * HTML scrapers for ParentSquare's server-rendered pages (Rails + SquareKit components).
 * Selectors were derived from a captured session (Dec 2026). They are unofficial and may break.
 */
import * as cheerio from "cheerio";
import type { CheerioAPI, Cheerio } from "cheerio";
import { BASE_URL } from "./http.js";

export const abs = (href?: string | null) => (href ? new URL(href, BASE_URL).toString() : null);
const clean = (s?: string | null) => (s || "").replace(/\s+/g, " ").trim();

/** "2026-12-13 20:23:34+00:00" -> ISO 8601 */
export function tsToIso(ts?: string | null): string | null {
  if (!ts) return null;
  const d = new Date(ts.trim().replace(" ", "T"));
  return isNaN(d.getTime()) ? ts : d.toISOString();
}

/** Convert author HTML to readable plain text (keeps line breaks). */
export function htmlToText($: CheerioAPI, el: Cheerio<any>): string {
  if (!el || el.length === 0) return "";
  const clone = el.clone();
  clone.find("br").replaceWith("\n");
  clone.find("img").each((_, img) => {
    const alt = $(img).attr("alt");
    $(img).replaceWith(alt ? ` [image: ${alt}] ` : " [image] ");
  });
  clone.find("p, div, li, h1, h2, h3, h4, tr, ul, ol").each((_, n) => {
    $(n).append("\n");
  });
  return clone
    .text()
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter((l, i, arr) => l !== "" || (i > 0 && arr[i - 1] !== ""))
    .join("\n")
    .trim();
}

// ---------------- navigation / identity ----------------

export interface NavInfo {
  user: { id: number | null; name: string | null; role: string | null };
  schools: { id: number; name: string | null }[];
  students: { id: number; name: string; grade: string | null; school: string | null; dashboardUrl: string }[];
  sections: { type: "section" | "group"; id: number; name: string; feedsUrl: string }[];
}

export function parseNav(html: string): NavInfo {
  const $ = cheerio.load(html);
  const schools = new Map<number, string | null>();
  const students: NavInfo["students"] = [];
  const sections: NavInfo["sections"] = [];
  let userId: number | null = null;
  let userName: string | null = null;
  let role: string | null = null;

  $('a[href^="/students/"][href$="/dashboard"]').each((_, a) => {
    const href = $(a).attr("href") || "";
    const m = href.match(/\/students\/(\d+)\/dashboard/);
    if (!m) return;
    const id = Number(m[1]);
    if (students.some((s) => s.id === id)) return;
    const text = clean($(a).text());
    const h = clean($(a).find("h4").first().text());
    const parts = text.split("•").map((p) => p.trim());
    let name = h;
    let grade: string | null = null;
    if (h) {
      const rest = text.startsWith(h) ? text.slice(h.length) : text;
      grade = clean(rest.split("•")[0]) || null;
    } else {
      const mm = parts[0].match(
        /^(.*?)\s+((?:Pre-?K|Kindergarten|Transitional Kindergarten|\d+(?:st|nd|rd|th) Grade|Grade \d+).*)$/i,
      );
      if (mm) {
        name = mm[1];
        grade = mm[2];
      } else name = parts[0];
    }
    students.push({ id, name, grade, school: parts[1] || null, dashboardUrl: abs(href)! });
  });

  $("a[href]").each((_, a) => {
    const href = $(a).attr("href") || "";
    let m = href.match(/^\/schools\/(\d+)(?:\/|$)/);
    if (m && !schools.has(Number(m[1]))) schools.set(Number(m[1]), null);
    m = href.match(/^\/schools\/(\d+)\/users\/(\d+)\/chats$/);
    if (m && userId === null) userId = Number(m[2]);
    m = href.match(/^\/(sections|groups)\/(\d+)(?:\/[a-z_]+)*$/);
    if (m) {
      const type = m[1] === "sections" ? "section" : "group";
      const id = Number(m[2]);
      if (!sections.some((s) => s.id === id && s.type === type))
        sections.push({ type, id, name: clean($(a).text()), feedsUrl: abs(href)! });
    }
  });
  userName = clean($(".current-user-name-display").first().text()) || null;
  role = clean($(".current-user-role-display").first().text()) || null;
  const dl = html.match(/dataLayer = (\[.*?\]);/);
  if (dl) {
    try {
      const d = JSON.parse(dl[1])[0];
      if (d?.userId && userId === null) userId = Number(d.userId);
      if (d?.schoolId && !schools.has(Number(d.schoolId))) schools.set(Number(d.schoolId), null);
    } catch {}
  }
  for (const [id] of schools) {
    const link = $(`a[href="/schools/${id}"]`).first();
    const t = clean(link.text());
    if (t) schools.set(id, t);
  }
  if (schools.size && [...schools.values()].every((v) => !v)) {
    const h = clean(
      $("h4")
        .filter((_, e) => /ELEMENTARY|SCHOOL|HIGH|ACADEMY|ISD/i.test($(e).text()))
        .first()
        .text(),
    );
    if (h) schools.set([...schools.keys()][0], h);
  }
  return {
    user: { id: userId, name: userName, role },
    schools: [...schools.entries()].map(([id, name]) => ({ id, name })),
    students,
    sections,
  };
}

// ---------------- posts ----------------

export interface Attachment {
  id: string | null;
  name: string;
  kind: string;
  downloadUrl: string | null;
  thumbnailUrl: string | null;
  fullUrl: string | null;
}

export interface EventInfo {
  dateLabel: string | null;
  timeLabel: string | null;
  startDate: string | null;
  endDate: string | null;
  allDay: boolean | null;
  repeats: string | null;
  icsUrl: string | null;
}

export interface PostSummary {
  id: number;
  title: string;
  url: string;
  author: string | null;
  authorUrl: string | null;
  publishedAt: string | null;
  publishedLabel: string | null;
  audience: string[];
  level: string | null;
  activity: string | null;
  text: string;
  images: string[];
  attachments: Attachment[];
  event: EventInfo | null;
  signupSummary: string | null;
  kind: "post" | "event" | "signup" | "photos";
}

export interface Pagination {
  page: number;
  nextPage: number | null;
  lastPage: number | null;
}

function parseAttachments($: CheerioAPI, scope: Cheerio<any>): Attachment[] {
  const out: Attachment[] = [];
  scope.find("ul.attachments > li").each((_, li) => {
    const $li = $(li);
    const dl = $li.find('a[href*="/attachment/"]').first();
    const href = dl.attr("href") || null;
    const idm = href?.match(/\/attachment\/(\d+)/);
    const img = $li.find("img").first();
    const name =
      clean(dl.text()).replace(/^Download\s*/i, "") ||
      clean(dl.attr("aria-label")).replace(/^Download\s*/i, "");
    const cls = ($li.attr("class") || "").trim();
    out.push({
      id: idm ? idm[1] : null,
      name,
      kind: cls || (img.length ? "image" : "file"),
      downloadUrl: abs(href),
      thumbnailUrl: img.attr("src") || null,
      fullUrl: img.attr("fallback") || null,
    });
  });
  return out.filter((a, i) => out.findIndex((b) => (b.id ?? b.name) === (a.id ?? a.name)) === i);
}

function parseEventInfo($: CheerioAPI, scope: Cheerio<any>): EventInfo | null {
  const cal = scope.find(".feed-cal").first();
  const btn = scope.find("[data-slot=event-date-button]").first();
  if (!cal.length && !btn.length) return null;
  let dateLabel: string | null = null;
  let timeLabel: string | null = null;
  if (btn.length) {
    dateLabel = clean(btn.find("[data-slot=event-date-button-date-label]").text()) || null;
    const wd = clean(btn.find("[data-slot=event-date-button-weekday]").text());
    timeLabel = clean(btn.find("[data-slot=event-date-button-time]").text()) || null;
    if (wd && dateLabel && !dateLabel.includes(wd)) dateLabel = `${wd}, ${dateLabel}`;
  } else {
    const month = clean(cal.find(".cal-month").text());
    const day = clean(cal.find(".cal-date").text());
    const right = cal.find(".cal-right > div");
    const wd = clean(right.eq(0).text());
    timeLabel = clean(right.eq(1).text()) || null;
    dateLabel = clean(`${wd}, ${month} ${day}`) || null;
  }
  let startDate: string | null = null;
  let endDate: string | null = null;
  let allDay: boolean | null = null;
  const g = scope.find('a[href*="google.com/calendar/event"]').first().attr("href");
  if (g) {
    const m = decodeURIComponent(g).match(/dates=(\d{8}(?:T\d{6}Z?)?)(?:\/(\d{8}(?:T\d{6}Z?)?))?/);
    if (m) {
      const fmt = (s: string) =>
        s.length === 8
          ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
          : s.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/, "$1-$2-$3T$4:$5:$6$7");
      startDate = fmt(m[1]);
      allDay = m[1].length === 8;
      if (m[2]) {
        if (allDay && m[2] !== m[1]) {
          const d = new Date(fmt(m[2]) + "T00:00:00Z");
          d.setUTCDate(d.getUTCDate() - 1); // Google all-day end date is exclusive (ParentSquare sometimes emits end == start)
          endDate = d.toISOString().slice(0, 10);
        } else endDate = fmt(m[2]);
      }
    }
  }
  const rep = scope.find("[data-feed-repeat]").first();
  const ics = scope.find('a[href*="/add_cal.ics"]').first().attr("href") || null;
  return {
    dateLabel,
    timeLabel,
    startDate,
    endDate: endDate || startDate,
    allDay,
    repeats: rep.length ? clean(rep.text()).replace(/\s*•\s*(Next|Previous).*$/, "") : null,
    icsUrl: abs(ics),
  };
}

function audienceFrom($: CheerioAPI, el: Cheerio<any>): string[] {
  const t = clean(el.text());
  return t
    ? t
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

const feedIdOf = ($: CheerioAPI, el: Cheerio<any>) => {
  const root = el
    .find('[id^="feed_"]')
    .filter((_, e) => /^feed_\d+$/.test($(e).attr("id") || ""))
    .first();
  return { root, id: Number((root.attr("id") || "").replace("feed_", "")) };
};

/** Feed list pages: /schools/:id/feeds, /sections/:id/feeds, /groups/:id/feeds, /schools/:id/sign_ups */
export function parseFeedList(html: string): { posts: PostSummary[]; pagination: Pagination } {
  const $ = cheerio.load(html);
  const posts: PostSummary[] = [];
  $("li.feeds-list-item").each((_, li) => {
    const $li = $(li);
    const { root, id } = feedIdOf($, $li);
    if (!id) return;
    const titleA = $li.find("[data-slot=post-header-title-link]").first();
    const author = $li.find("[data-slot=post-header-author]").first();
    const ts = $li.find(".time-ago").first();
    const metaSpans = $li.find("[data-slot=post-header-meta-text] span");
    const label = metaSpans.length ? clean(metaSpans.last().text()) : null;
    let levels: string[] = [];
    try {
      levels = JSON.parse(root.attr("data-feed-levels") || "[]");
    } catch {
      levels = audienceFrom($, $li.find("[data-slot=post-header-group]").first());
    }
    const desc = $li.find(".expanded-text.description-text .description").first();
    const body = desc.length ? desc : $li.find(".description.truncated-text").first();
    const attachments = parseAttachments($, $li);
    const event = parseEventInfo($, $li);
    const images = body
      .find("img")
      .map((_, i) => $(i).attr("src") || "")
      .get()
      .filter(Boolean);
    const activity = clean($li.find("[data-slot=post-header-activity-text]").text()) || null;
    const signupSummary =
      clean($li.find("[data-slot=post-header-activity-text], .color-highlight").first().text()) || null;
    const hasSignup =
      $li.find(".volunteer-list, .wish-list-item-row").length > 0 || /\d+\/\d+\s+(Items|Spots)/i.test(signupSummary || "");
    posts.push({
      id,
      title: clean(titleA.text()) || clean($li.find("[data-slot=post-header-title]").text()),
      url: abs(`/feeds/${id}`)!,
      author: clean(author.text()) || null,
      authorUrl: abs(author.attr("href")),
      publishedAt: tsToIso(ts.attr("data-timestamp")),
      publishedLabel: label && label !== "•" ? label : null,
      audience: levels,
      level: root.attr("data-current-feed-level") || null,
      activity,
      text: htmlToText($, body),
      images,
      attachments,
      event,
      signupSummary,
      kind: hasSignup ? "signup" : event ? "event" : attachments.some((a) => a.kind === "image") ? "photos" : "post",
    });
  });
  return { posts, pagination: parsePagination($, html) };
}

export function parsePagination($: CheerioAPI, html: string): Pagination {
  let nextPage: number | null = null;
  let lastPage: number | null = null;
  $("a[href*='page=']").each((_, a) => {
    const href = $(a).attr("href") || "";
    const m = href.match(/[?&]page=(\d+)/);
    if (!m) return;
    const n = Number(m[1]);
    const txt = clean($(a).text()).toLowerCase();
    if (txt.includes("next") || $(a).attr("rel") === "next") nextPage = n;
    lastPage = Math.max(lastPage ?? 0, n);
  });
  return { page: 0, nextPage, lastPage };
}

export interface Comment {
  id: string | null;
  author: string | null;
  authorUrl: string | null;
  text: string;
  time: string | null;
}

export interface PostDetail extends Omit<PostSummary, "level"> {
  comments: Comment[];
  commentCount: number | null;
  appreciations: string | null;
  signup: SignupDetail | null;
}

/** Post detail page /feeds/:id (also used for event and sign-up details). */
export function parseFeedDetail(html: string, feedId: number): PostDetail {
  const $ = cheerio.load(html);
  const root = $(`#feed_${feedId}`).first();
  const scope = root.length ? root : $("body");
  const title = clean(scope.find(".feed-title .subject").first().text());
  const authorA = scope.find(".feed-metadata-from a").first();
  const author = authorA.length ? authorA : scope.find(".feed-metadata-from").first();
  const ts = scope.find(".time-ago").first();
  const timeLi = scope.find(".feed-metadata-time").first();
  const label =
    clean(
      timeLi
        .find("span")
        .filter((_, s) => /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/.test($(s).text()) && /,/.test($(s).text()))
        .first()
        .text(),
    ) || null;
  const audience = audienceFrom($, timeLi.find(".text-dark").first());
  const desc = scope.find(".description.ps-author-html").first();
  const attachments = parseAttachments($, scope);
  const event = parseEventInfo($, scope);
  const images = desc
    .find("img")
    .map((_, i) => $(i).attr("src") || "")
    .get()
    .filter(Boolean);
  const meta = clean(scope.find("ul.feed-metadata").first().text());
  const signupSummary = clean(scope.find("ul.feed-metadata .color-highlight").first().text()) || null;

  const comments: Comment[] = [];
  scope
    .find(".comments")
    .first()
    .children()
    .each((_, c) => {
      const $c = $(c);
      const a = $c.find("a.user-name, .comment-author a, a[href*='/users/']").first();
      const t = $c.find(".time-ago").first();
      const textEl = $c.find(".comment-text, .comment-body, .comment-content-text, .description").first();
      const text = htmlToText($, textEl.length ? textEl : $c);
      if (!text) return;
      comments.push({
        id: ($c.attr("id") || "").replace(/^comment_/, "") || null,
        author: clean(a.text()) || null,
        authorUrl: abs(a.attr("href")),
        text,
        time: tsToIso(t.attr("data-timestamp")),
      });
    });
  // .comment-count lives in the right sidebar (#feed_{id}_right), outside #feed_{id}
  const ccEl = scope.find(".comment-count").first().length ? scope.find(".comment-count").first() : $(".comment-count").first();
  const cc = clean(ccEl.text()).match(/(\d+)\s+comment/);
  const apprEl = $("[data-feed-note=appreciations]").first().length
    ? $("[data-feed-note=appreciations]").first()
    : $(".feed-appreciations, #feed_" + feedId + "_right [class*=appreciation]").filter((_, e) => /appreciate/.test($(e).text())).first();
  const appr = clean(apprEl.text()) || null;
  const signup = parseSignupLists($, scope);
  return {
    id: feedId,
    title,
    url: abs(`/feeds/${feedId}`)!,
    author: clean(author.text()) || null,
    authorUrl: abs(author.attr("href")),
    publishedAt: tsToIso(ts.attr("data-timestamp")),
    publishedLabel: label,
    audience,
    activity: (meta.match(/\b\d+\s+files?\b/) || [])[0] || null,
    text: htmlToText($, desc),
    images,
    attachments,
    event,
    signupSummary,
    kind: signup ? "signup" : event ? "event" : attachments.some((a) => a.kind === "image") ? "photos" : "post",
    comments,
    commentCount: cc ? Number(cc[1]) : comments.length ? comments.length : null,
    appreciations: appr,
    signup,
  };
}

// ---------------- sign-ups ----------------

export interface SignupEntry {
  id: string | null;
  name: string;
  userUrl: string | null;
  quantityNote: string | null;
  note: string | null;
}
export interface SignupItem {
  id: string | null;
  name: string;
  open: number | null;
  filled: number | null;
  quantity: number | null;
  status: string | null;
  signups: SignupEntry[];
}
export interface SignupList {
  heading: string | null;
  date: string | null;
  items: SignupItem[];
}
export interface SignupDetail {
  lists: SignupList[];
  totalItems: number;
  totalOpen: number;
}

function intOrNull(s: string | undefined | null): number | null {
  if (!s) return null;
  const m = s.match(/-?\d+/);
  return m ? Number(m[0]) : null;
}

export function parseSignupLists($: CheerioAPI, scope: Cheerio<any>): SignupDetail | null {
  const lists = scope.find(".volunteer-list");
  if (!lists.length) return null;
  const out: SignupList[] = [];
  lists.each((_, l) => {
    const $l = $(l);
    const items: SignupItem[] = [];
    $l.find(".wish-list-item-row, [id^='volunteer_list_item_'], [id^='volunteer_list_'][id*='slot']").each((_, r) => {
      const $r = $(r);
      const nameEl = $r.find(".wish-list-item-name, .volunteer-list-time").first();
      const open = intOrNull($r.find(".count-open").first().text());
      const filled = intOrNull($r.find(".count-filled").first().text());
      const mob = clean($r.find(".wish-list-item-quantity").first().text());
      const qty = mob.match(/of\s+(\d+)/);
      const signups: SignupEntry[] = [];
      $r.find("li.col-sign-ups-entry").each((_, e) => {
        const $e = $(e);
        const a = $e.find("a").first();
        const nm = clean(a.length ? a.text() : $e.clone().children().remove().end().text()).replace(/^•\s*/, "");
        signups.push({
          id: ($e.attr("id") || "").replace(/^sign_up_/, "") || null,
          name: nm,
          userUrl: abs(a.attr("href")),
          quantityNote: clean($e.find(".sign-up-note").first().text()) || null,
          note: clean($e.find("p").first().text()) || null,
        });
      });
      items.push({
        id: ($r.attr("id") || "").split("_").pop() || null,
        name: clean(nameEl.text()),
        open,
        filled,
        quantity: qty ? Number(qty[1]) : open !== null && filled !== null ? open + filled : null,
        status: $r.find("[data-sign-up-button]").first().attr("data-sign-up-button") || null,
        signups,
      });
    });
    out.push({
      heading: clean($l.find(".wish-list-head, h3").first().text()) || null,
      date: clean($l.find(".wish-list-date h4").first().text()) || null,
      items,
    });
  });
  const all = out.flatMap((l) => l.items);
  return { lists: out, totalItems: all.length, totalOpen: all.reduce((s, i) => s + (i.open ?? 0), 0) };
}

export interface SignupSummary {
  id: number;
  title: string;
  url: string;
  author: string | null;
  publishedAt: string | null;
  summary: string | null;
  audience: string[];
  dates: string[];
  itemCount: number;
  openCount: number;
  counts: SignupCounts | null;
}

export interface SignupCounts {
  /** Number of sign-up items (rows) across all lists. */
  items: number;
  /** Items with no open slots left. */
  itemsFilled: number;
  /** Items that still have open slots. */
  itemsOpen: number;
  /** Sum of filled quantities (units pledged). Can exceed requestedUnits when people pledge more than asked. */
  filledUnits: number;
  openUnits: number;
  /** Sum of requested quantities ("N of Q filled"). */
  requestedUnits: number;
}

export function signupCounts(detail: SignupDetail | null): SignupCounts | null {
  if (!detail) return null;
  const all = detail.lists.flatMap((l) => l.items);
  return {
    items: all.length,
    itemsFilled: all.filter((i) => i.open === 0 || (i.open === null && (i.filled ?? 0) > 0 && (i.quantity ?? 0) <= (i.filled ?? 0))).length,
    itemsOpen: all.filter((i) => (i.open ?? 0) > 0).length,
    filledUnits: all.reduce((s, i) => s + (i.filled ?? 0), 0),
    openUnits: all.reduce((s, i) => s + (i.open ?? 0), 0),
    requestedUnits: all.reduce((s, i) => s + (i.quantity ?? 0), 0),
  };
}

export function parseSignupIndex(html: string): SignupSummary[] {
  const $ = cheerio.load(html);
  const out: SignupSummary[] = [];
  $("li.feeds-list-item").each((_, li) => {
    const $li = $(li);
    const { root, id } = feedIdOf($, $li);
    if (!id) return;
    const detail = parseSignupLists($, $li);
    let levels: string[] = [];
    try {
      levels = JSON.parse(root.attr("data-feed-levels") || "[]");
    } catch {}
    out.push({
      id,
      title: clean($li.find("[data-slot=post-header-title], h2").first().text()),
      url: abs(`/feeds/${id}`)!,
      author: clean($li.find("[data-slot=post-header-author], .feed-metadata-from").first().text()) || null,
      publishedAt: tsToIso($li.find(".time-ago").first().attr("data-timestamp")),
      summary:
        clean($li.find("[data-slot=post-header-activity-text], .feed-metadata .color-highlight").first().text()) || null,
      audience: levels,
      dates: detail ? detail.lists.map((l) => l.date).filter((d): d is string => !!d) : [],
      itemCount: detail?.totalItems ?? 0,
      openCount: detail?.totalOpen ?? 0,
      counts: signupCounts(detail),
    });
  });
  return out;
}

// ---------------- photos / files ----------------

export interface MediaPost {
  feedId: number;
  title: string;
  url: string;
  author: string | null;
  dateLabel: string | null;
  text: string;
  attachments: Attachment[];
  audience: string[];
}

export function parseMediaIndex(html: string): { items: MediaPost[]; pagination: Pagination } {
  const $ = cheerio.load(html);
  const items: MediaPost[] = [];
  $(".ps-accordion-group[id^='feed']").each((_, g) => {
    const $g = $(g);
    const feedId = Number(($g.attr("id") || "").replace("feed", ""));
    if (!feedId) return;
    const meta = $g.find("ul.note-at-top li");
    const lis = meta
      .map((_, l) => clean($(l).text()).replace(/^•\s*/, ""))
      .get()
      .filter((t) => t && t !== "." && t !== "•");
    const author = clean(meta.first().text()) || null;
    // audience: last <li> of ul.note-at-top holds "<span>.</span> <span>Audience, List</span>"
    const audLi = meta.last();
    const audText = clean(audLi.find("span").last().text());
    const audience =
      meta.length > 1 && audLi.find("span").length >= 2
        ? audText
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
    const dateLabel =
      lis.find((t) => /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/.test(t) && /\bat\b/.test(t) && !/^Updated/.test(t)) ||
      null;
    items.push({
      feedId,
      title: clean($g.find(".subject").first().text()),
      url: abs(`/feeds/${feedId}`)!, 
      author,
      dateLabel,
      text: htmlToText($, $g.find(".description.ps-author-html").first()),
      attachments: parseAttachments($, $g),
      audience,
    });
  });
  return { items, pagination: parsePagination($, html) };
}

// ---------------- notices (inferred markup) ----------------

export interface Notice {
  id: string | null;
  type: string | null;
  title: string | null;
  text: string;
  date: string | null;
  url: string | null;
}

/**
 * Alerts & Notices page (/schools/:id/notices?html=true).
 * The captured response body for this page was empty; selectors are INFERRED from front-end JS
 * (#notices-v1-1-list container, .notice-type-* items).
 */
export function parseNotices(html: string): { notices: Notice[]; note?: string } {
  const $ = cheerio.load(html);
  // Verified live (Dec 2026): the page content sits in div#notices; empty state is <p>You have no new notices.</p>
  const list = $("#notices, #notices-v1-1-list, .notices-v1-1-list").first();
  const scope = list.length ? list : $("[role=main]").first();
  const notices: Notice[] = [];
  scope.find("[class*='notice-type-'], .notice-item, li[id^='notice_'], div[id^='notice_']").each((_, n) => {
    const $n = $(n);
    if ($n.parents("[class*='notice-type-']").length) return; // nested
    const cls = ($n.attr("class") || "").split(/\s+/).find((c) => c.startsWith("notice-type-"));
    const link = $n.find("a[href]").first();
    const t = $n.find(".time-ago, time").first();
    notices.push({
      id: $n.attr("id") || $n.attr("data-id") || null,
      type: cls ? cls.replace("notice-type-", "") : null,
      title: clean($n.find("h2, h3, h4, .subject, .title").first().text()) || null,
      text: htmlToText($, $n),
      date: tsToIso(t.attr("data-timestamp") || t.attr("datetime")) || clean(t.text()) || null,
      url: abs(link.attr("href")),
    });
  });
  const txt = clean(scope.text());
  const empty = scope.find("p").filter((_, e) => /no new notices|no notices/i.test($(e).text())).first();
  const note =
    notices.length === 0
      ? empty.length
        ? clean(empty.text()) + " " + clean(scope.find(".ps-remark").first().text())
        : txt
          ? txt.slice(0, 300)
          : "No notices found on page"
      : undefined;
  return { notices, note };
}

// ---------------- student dashboard ----------------

export interface DashboardClass {
  name: string;
  teachers: { name: string; userId: number | null }[];
}

/** Classes listed on /students/:id/dashboard (ul.sections-list): class name + teacher links. No section ids are present. */
export function parseDashboardClasses(html: string): DashboardClass[] {
  const $ = cheerio.load(html);
  const out: DashboardClass[] = [];
  $("ul.sections-list > li.sections-list-item").each((_, li) => {
    const $li = $(li);
    const name = clean($li.find(".sections-list-info .bold").first().text());
    if (!name) return;
    const teachers: DashboardClass["teachers"] = [];
    $li.find('.sections-list-info a[href*="/users/"]').each((_, a) => {
      const t = clean($(a).find("[data-slot=link-label]").text()) || clean($(a).text());
      const m = ($(a).attr("href") || "").match(/\/users\/(\d+)/);
      if (t && !teachers.some((x) => x.name === t)) teachers.push({ name: t, userId: m ? Number(m[1]) : null });
    });
    out.push({ name, teachers });
  });
  return out;
}

export function parseStudentDashboard(html: string) {
  const $ = cheerio.load(html);
  const main = $(".fixed-height-block").first().length ? $(".fixed-height-block").first().parent() : $("body");
  const text = clean(main.text());
  const sid = text.match(/Student ID\s+(\S+)/);
  const att = $('a[href*="/attendance_plus/students/"]').first().attr("href") || null;
  return { studentExternalId: sid ? sid[1] : null, attendanceUrl: abs(att), classes: parseDashboardClasses(html), text: text.slice(0, 1200) };
}
