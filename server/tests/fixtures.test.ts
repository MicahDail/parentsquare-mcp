// Offline check: run the HTML parsers against the captured pages in ../fixtures/pages (scrubbed copies of captured pages).
import fs from "node:fs";
import path from "node:path";
import * as P from "../src/parse.js";
import { parseIcs, filterEvents } from "../src/ics.js";
import * as S from "../src/students.js";
import * as R from "../src/roster.js";
import { describe, test, expect } from "vitest";

const here = path.resolve(__dirname);
const dir = path.resolve(here, "../fixtures/pages");
const rd = (f) => fs.readFileSync(path.join(dir, f), "utf8");
// Each former check() becomes one vitest test; checks share fixtures computed below.
const pending: Array<[string, () => boolean]> = [];
const check = (name: string, cond: boolean, _info = "") => {
  pending.push([name, () => cond]);
};

const nav = P.parseNav(rd("feeds.html"));
check("nav: user id", nav.user.id === 30000001, String(nav.user.id));
check("nav: schools", nav.schools.some((s) => s.id === 10001), JSON.stringify(nav.schools));
check("nav: students", nav.students.length === 2, nav.students.map((s) => `${s.name} (${s.grade})`).join(", "));
check("nav: sections/groups", nav.sections.length === 3, nav.sections.map((s) => s.name).join(", "));

const fl = P.parseFeedList(rd("feeds.html"));
check("feed list: 10 posts", fl.posts.length === 10, `${fl.posts.length}`);
check("feed list: pagination", fl.pagination.nextPage === 2 && fl.pagination.lastPage === 31, JSON.stringify(fl.pagination));
check("feed list: timestamps ISO", fl.posts.every((p) => p.publishedAt && p.publishedAt.endsWith("Z")));
check("feed list: event detected", fl.posts.some((p) => p.kind === "event" && p.event?.startDate));
check("feed list: attachments", fl.posts.some((p) => p.attachments.length > 0));

for (const [f, id, kind] of [["event_detail.html", 70000001, "event"], ["signup_detail.html", 70000002, "signup"], ["photo_detail.html", 70000003, "photos"]]) {
  const d = P.parseFeedDetail(rd(f), id);
  check(`detail ${id}: title`, !!d.title, d.title);
  check(`detail ${id}: kind=${kind}`, d.kind === kind, d.kind);
  check(`detail ${id}: author+date`, !!d.author && !!d.publishedAt, `${d.author} ${d.publishedAt}`);
  if (kind === "event") check(`detail ${id}: event dates`, d.event?.startDate === "2026-12-18" && d.event?.endDate === "2026-12-18", JSON.stringify(d.event));
  if (kind === "signup") check(`detail ${id}: signup items`, d.signup?.totalItems === 14, `${d.signup?.totalItems} items, ${d.signup?.lists[0]?.items[0]?.signups.length} signups on first item`);
  if (kind === "photos") check(`detail ${id}: attachment`, d.attachments.length === 1 && !!d.attachments[0].downloadUrl);
}
const su = P.parseSignupIndex(rd("sign_ups.html"));
check("sign-ups index", su.length === 2 && su.every((s) => s.itemCount > 0), su.map((s) => `${s.title}: ${s.summary}`).join(" | "));
for (const [f, kind] of [["photos.html", "image"], ["files.html", "file"]]) {
  const m = P.parseMediaIndex(rd(f));
  check(`media ${f}`, m.items.length === 10 && m.items.every((i) => i.attachments.length > 0), `${m.items.length} posts, next=${m.pagination.nextPage}`);
}
const dash = P.parseStudentDashboard(rd("student_b_dashboard.html"));
check("student dashboard", !!dash.studentExternalId && !!dash.attendanceUrl);
// ---- live samples captured 2026-12-13 after password login (sanitized) ----
const live = path.resolve(here, "../fixtures/live");
{
  const rl = (f) => fs.readFileSync(path.join(live, f), "utf8");
  const nav2 = P.parseNav(rl("feeds_p1.html"));
  check("live nav", nav2.user.id === 30000001 && nav2.students.length === 2, `${nav2.user.name} / ${nav2.students.length} students`);
  const fl2 = P.parseFeedList(rl("feeds_p1.html"));
  check("live feed list", fl2.posts.length === 10 && fl2.pagination.nextPage === 2, `${fl2.posts.length} posts`);
  const pd = P.parseFeedDetail(rl("post_detail.html"), 70000004);
  check("live post detail 70000004", pd.title === "Sample Post Title" && pd.author === "Teacher D" && !!pd.publishedAt && pd.text.length > 0, `${pd.title} | comments=${pd.commentCount} | appreciations=${pd.appreciations}`);
  check("live post detail: comment count parsed", pd.commentCount === 0, String(pd.commentCount));
  const ev = P.parseFeedDetail(rl("event_detail.html"), 70000001);
  check("live event detail", ev.kind === "event" && ev.event?.startDate === "2026-12-18", JSON.stringify(ev.event?.startDate));
  const sd = P.parseFeedDetail(rl("signup_detail.html"), 70000002);
  check("live sign-up detail", sd.signup?.totalItems === 14, `${sd.signup?.totalItems} items`);
  const ph = P.parseFeedDetail(rl("photo_detail.html"), 70000003);
  check("live photo post detail", ph.attachments.length === 1, ph.attachments[0]?.name);
  const su2 = P.parseSignupIndex(rl("sign_ups.html"));
  check("live sign-ups index", su2.length === 2, su2.map((s) => s.summary).join(" | "));
  for (const f of ["photos.html", "files.html"]) {
    const m = P.parseMediaIndex(rl(f));
    check(`live ${f}`, m.items.length === 10 && m.items.every((i) => i.attachments.length > 0), `${m.items.length} posts`);
  }
  const nt = P.parseNotices(rl("notices.html"));
  check("live notices (empty state)", nt.notices.length === 0 && /no new notices/i.test(nt.note || "") && !/Send Note/.test(nt.note || ""), nt.note);
  const dash2 = P.parseStudentDashboard(rl("student_b.html"));
  check("live student dashboard", !!dash2.studentExternalId && !!dash2.attendanceUrl);
  const cal = JSON.parse(rl("calendar-events.json"));
  check("live calendar json", Array.isArray(cal.school) && Array.isArray(cal.class) && Array.isArray(cal.district), `school=${cal.school.length} class=${cal.class.length} district=${cal.district.length} group=${JSON.stringify(cal.group)}`);
  const dir = JSON.parse(rl("directory.json"));
  if (fs.existsSync(path.join(live, "calendars.ics"))) {
    const ics = parseIcs(rl("calendars.ics"));
    check("live calendars.ics parsed", ics.events.length > 0 && ics.prodId === "icalendar-ruby", `${ics.events.length} events, tz=${ics.timeZone}`);
    check("live calendars.ics: every event has uid+start", ics.events.every((e) => e.uid && /^\d{4}-\d{2}-\d{2}/.test(e.start)));
    check("live calendars.ics: all-day inclusive end >= start", ics.events.filter((e) => e.allDay).every((e) => !e.endDateInclusive || e.endDateInclusive >= e.start));
    check("ics filter", filterEvents(ics.events, "2026-12-18", "2026-12-31").every((e) => (e.endDateInclusive || e.start) >= "2026-12-18" && e.start.slice(0, 10) <= "2026-12-31"));
  }
  check("live directory json", dir.data?.attributes?.staff_count === 55, `staff=${dir.data?.attributes?.staff_count}`);
  // ---- students (list_students), scope labels from the same page, sign-up counts ----
  const wcls = P.parseDashboardClasses(rl("student_a.html"));
  const rcls = P.parseDashboardClasses(rl("student_b.html"));
  check("dashboard classes: StudentA", wcls.length === 1 && wcls[0].name === "KINDERGARTEN-01-TEACHER-A" && wcls[0].teachers.length === 1, JSON.stringify(wcls.map((c) => [c.name, c.teachers.map((t) => t.name)])));
  check("dashboard classes: StudentB", rcls.length === 1 && rcls[0].name === "Teacher E's Homeroom" && rcls[0].teachers.length === 4, JSON.stringify(rcls.map((c) => [c.name, c.teachers.map((t) => t.name)])));
  const secs = nav2.sections.filter((x) => x.type === "section");
  check("class name -> section id via nav", secs.some((x) => x.name === wcls[0].name && x.id === 50000001) && secs.some((x) => S.norm(x.name) === S.norm(rcls[0].name) && x.id === 50000002));
  const gw = JSON.parse(rl("groups_student_a.json")), gr = JSON.parse(rl("groups_student_b.json"));
  const glist = (d) => (d.groupsIndex?.list?.categorizedGroups || []).flatMap((c) => c.groups || []);
  check("groups by student (GetGroups)", glist(gw).length === 0 && glist(gr).some((g) => g.id === 6000001), `studentA=${glist(gw).length} studentB=${glist(gr).map((g) => g.name)}`);
  const ctx = { schoolNames: ["EXAMPLE ELEMENTARY"], classes: [{ id: 50000001, name: wcls[0].name }, { id: 50000002, name: rcls[0].name }], groups: [{ id: 6000001, name: "Example Group A" }] };
  check("scope: district audience", S.classifyAudience(["EXAMPLE ELEMENTARY", "EXAMPLE HIGH SCHOOL", "EXAMPLE JUNIOR HIGH"], ctx).scope === "district");
  check("scope: school audience", S.classifyAudience(["EXAMPLE ELEMENTARY"], ctx).scope === "school");
  const g5 = S.classifyAudience(["Teacher C's Homeroom", "Teacher B's Homeroom", "Teacher D's Homeroom", "Teacher E's Homeroom"], ctx);
  check("scope: grade-wide class audience", g5.scope === "class:Teacher C's Homeroom, Teacher B's Homeroom, Teacher D's Homeroom, Teacher E's Homeroom" && g5.scopes.length === 4, g5.scope);
  const kg = S.classifyAudience(["KINDERGARTEN-01-TEACHER-A"], ctx);
  check("scope: kindergarten audience", kg.scope === "class:KINDERGARTEN-01-TEACHER-A", kg.scope);
  const gp = S.classifyAudience(["Example Group A"], ctx);
  check("scope: group audience", gp.scope === "group:Example Group A", gp.scope);
  const fl3 = P.parseFeedList(rl("feeds_p1.html"));
  const sc3 = fl3.posts.map((p) => S.classifyAudience(p.audience, ctx).scope);
  check("live school feed p1 has both children's class posts", sc3.some((x) => x === "class:KINDERGARTEN-01-TEACHER-A") && sc3.some((x) => x.includes("Teacher E's Homeroom")), JSON.stringify([...new Set(sc3)]));
  const sk = P.parseFeedList(rl("section_a_feeds.html")), s5 = P.parseFeedList(rl("section_b_feeds.html")), gg = P.parseFeedList(rl("group_a_feeds.html"));
  check("section/group feeds parse", sk.posts.length === 10 && s5.posts.length === 10 && gg.posts.length > 0, `k=${sk.posts.length} 5th=${s5.posts.length} group=${gg.posts.length}`);
  const mp = P.parseMediaIndex(rl("photos.html"));
  check("media audience parsed", mp.items.every((i) => i.audience.length > 0) && mp.items.some((i) => i.audience.includes("KINDERGARTEN-01-TEACHER-A")) && mp.items.some((i) => i.audience.includes("Teacher E's Homeroom")), JSON.stringify(mp.items.map((i) => i.audience.join("/"))));
  const ctxFrom = (html) => {
    const n = P.parseNav(html);
    return { schoolNames: n.schools.map((x) => x.name || "").filter(Boolean), classes: n.sections.filter((x) => x.type === "section"), groups: n.sections.filter((x) => x.type === "group") };
  };
  for (const f of ["sign_ups.html", "photos.html", "files.html"]) {
    const c = ctxFrom(rl(f));
    check(`nav classes/groups parsed from ${f} itself`, c.classes.length === 2 && c.groups.length === 1 && c.schoolNames.includes("EXAMPLE ELEMENTARY"), JSON.stringify([...c.classes, ...c.groups].map((x) => x.name)));
  }
  const suScopes = P.parseSignupIndex(rl("sign_ups.html")).map((x) => S.classifyAudience(x.audience, ctxFrom(rl("sign_ups.html"))).scope);
  check("sign-up scopes from same page", suScopes.some((x) => x.includes("Teacher E's Homeroom")) && suScopes.includes("class:KINDERGARTEN-01-TEACHER-A"), JSON.stringify(suScopes));
  const mScopes = P.parseMediaIndex(rl("photos.html")).items.map((x) => S.classifyAudience(x.audience, ctxFrom(rl("photos.html"))).scope);
  check("photo scopes from same page", mScopes.includes("school") && mScopes.includes("class:KINDERGARTEN-01-TEACHER-A") && mScopes.some((x) => x.includes("Teacher E's Homeroom")), JSON.stringify([...new Set(mScopes)]));
  check("event scopes from event JSON", S.classifyEvent("class", "KINDERGARTEN-01-TEACHER-A").scope === "class:KINDERGARTEN-01-TEACHER-A" && S.classifyEvent("district", null).scope === "district" && S.classifyEvent("school", "EXAMPLE ELEMENTARY").scope === "school");
  const sux = P.parseSignupIndex(rl("sign_ups.html"));
  const k = sux.find((x) => x.id === 70000005), b = sux.find((x) => x.id === 70000002);
  check("sign-up counts 70000005", k?.counts?.items === 11 && k?.counts?.filledUnits === 74 && k?.counts?.requestedUnits === 11 && k?.counts?.itemsFilled === 11, JSON.stringify(k?.counts));
  check("sign-up counts 70000002", b?.counts?.items === 14 && b?.counts?.filledUnits === 53 && b?.counts?.requestedUnits === 53, JSON.stringify(b?.counts));
}

// ---- 0.4.0 roster join (class/group -> child) ----
{
  
  const roster = {
    userId: 30000001, schoolId: 10001, schoolName: "EXAMPLE ELEMENTARY", fetchedAt: new Date().toISOString(),
    classesFetchedAt: "", groupsFetchedAt: "", unknownChecked: {},
    students: [
      { id: 40000001, name: "StudentA Example", classes: [{ id: 50000001, name: "KINDERGARTEN-01-TEACHER-A", teachers: [] }], groups: [] },
      { id: 40000002, name: "StudentB Example", classes: [{ id: 50000002, name: "Teacher E's Homeroom", teachers: [] }], groups: [{ id: 6000001, name: "Example Group A" }] },
    ],
  };
  const names = (j) => j.students.map((s) => s.name.split(" ")[0]).sort().join("+") || "none";
  const cases = [
    ["school", ["school"], "StudentA+StudentB"],
    ["district", ["district"], "StudentA+StudentB"],
    ["kindergarten class", ["class:KINDERGARTEN-01-TEACHER-A"], "StudentA"],
    ["grade-wide 5th grade", ["class:Teacher C's Homeroom", "class:Teacher B's Homeroom", "class:Teacher D's Homeroom", "class:Teacher E's Homeroom"], "StudentB"],
    ["example group", ["group:Example Group A"], "StudentB"],
    ["other homeroom only", ["class:Teacher B's Homeroom"], "none"],
  ];
  for (const [label, scopes, want] of cases) {
    const j = R.joinStudents(scopes, roster);
    check("roster join: " + label + " -> " + want, names(j) === want, names(j) + " unmatched=" + JSON.stringify(j.unmatched));
  }
  const other = R.joinStudents(["class:Teacher B's Homeroom"], roster);
  check("roster join: unknown class reported as unmatched", other.unmatched.length === 1 && other.unmatched[0] === "class:Teacher B's Homeroom");
  const grade = R.joinStudents(cases[3][1], roster);
  check("roster join: grade-wide lists unmatched homerooms but matched StudentB", grade.unmatched.length === 3, JSON.stringify(grade.unmatched));
  check("roster join: group id -> StudentB", R.studentsForGroupId(6000001, roster).map((s) => s.id).join() === "40000002");
  check("roster join: unknown group id -> none", R.studentsForGroupId(1, roster).length === 0);
  const tmp = fs.mkdtempSync("/tmp/psq-roster-fx-");
  process.env.PARENTSQUARE_ROSTER_FILE = path.join(tmp, "roster.json");
  R.saveRoster(roster);
  const mode = fs.statSync(process.env.PARENTSQUARE_ROSTER_FILE).mode & 0o777;
  const back = R.loadRoster(null, 10001);
  check("roster file: saved mode 600 and reloaded by school", mode === 0o600 && back?.students.length === 2 && R.loadRoster(30000001, 10001)?.userId === 30000001, "mode=" + mode.toString(8));
  check("roster file: onlyCachedSchoolId", R.onlyCachedSchoolId() === 10001);
  check("roster staleness: fresh not stale", R.isStale(back) === false);
  check("roster staleness: 8 days old is stale", R.isStale({ ...back, fetchedAt: new Date(Date.now() - 8 * 86400000).toISOString() }) === true);
  fs.rmSync(tmp, { recursive: true, force: true });
  delete process.env.PARENTSQUARE_ROSTER_FILE;
}
describe("fixture checks (ported from scripts/test-fixtures.mjs)", () => {
  test("77 checks were ported", () => {
    expect(pending.length).toBe(77);
  });
  for (const [name, fn] of pending) test(name, () => expect(fn(), name).toBe(true));
});
