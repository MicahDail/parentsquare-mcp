import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { MockSite, standardRoutes, tempDir } from "./helpers.js";

const fx = (f: string) => fs.readFileSync(path.resolve(__dirname, "../fixtures/live", f), "utf8");
const html = (body: string) => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body });
const json = (body: string) => ({ status: 200, headers: { "content-type": "application/json" }, body });

let site: MockSite;
let dir: string;
const KEYS = ["PARENTSQUARE_BASE_URL", "PARENTSQUARE_EMAIL", "PARENTSQUARE_PASSWORD", "PARENTSQUARE_CACHE_FILE", "PARENTSQUARE_LOGIN_GUARD_FILE", "PARENTSQUARE_ROSTER_FILE", "PARENTSQUARE_MIN_DELAY_MS", "PARENTSQUARE_SESSION_COOKIE", "PARENTSQUARE_ROSTER_UNKNOWN_COOLDOWN_MIN"];
const saved: Record<string, string | undefined> = {};

/** Feed page built from the fixture nav plus synthetic post cards with given audiences. */
function feedWith(audiences: string[][]) {
  const nav = fx("feeds_p1.html");
  const items = audiences
    .map(
      (a, i) =>
        '<li class="feeds-list-item"><div id="feed_' + (80000000 + i) + '" data-feed-levels="' + JSON.stringify(a).replace(/"/g, "&quot;") + '" data-current-feed-level="EXAMPLE ELEMENTARY"><h2><a href="/feeds/' + (80000000 + i) + '">Post ' + i + "</a></h2></div></li>",
    )
    .join("");
  const start = nav.indexOf('<ul class="feeds-list">');
  const end = nav.indexOf("</ul>", nav.lastIndexOf("feeds-list-item")) + "</ul>".length;
  return nav.slice(0, start) + '<ul class="feeds-list">' + items + "</ul>" + nav.slice(end);
}

beforeEach(async () => {
  for (const k of KEYS) saved[k] = process.env[k];
  site = await new MockSite().start();
  standardRoutes(site);
  dir = tempDir();
  process.env.PARENTSQUARE_BASE_URL = site.url;
  process.env.PARENTSQUARE_EMAIL = "parent@example.com";
  process.env.PARENTSQUARE_PASSWORD = "pw-secret";
  delete process.env.PARENTSQUARE_SESSION_COOKIE;
  process.env.PARENTSQUARE_CACHE_FILE = path.join(dir, "session.json");
  process.env.PARENTSQUARE_LOGIN_GUARD_FILE = path.join(dir, "login-guard.json");
  process.env.PARENTSQUARE_ROSTER_FILE = path.join(dir, "roster.json");
  process.env.PARENTSQUARE_MIN_DELAY_MS = "0";
  const signedIn = (body: string) => (req: any) => (String(req.headers.cookie || "").includes("ps_r=") ? html(body) : { status: 302, headers: { location: "/signin" } });
  site.on("GET /", (req) => (String(req.headers.cookie || "").includes("ps_r=") ? { status: 302, headers: { location: "/schools/10001/feeds" } } : { status: 302, headers: { location: "/signin" } }));
  site.on("GET /schools/10001/feeds", signedIn(fx("feeds_p1.html")));
  site.on("GET /students/40000001/dashboard", signedIn(fx("student_a.html")));
  site.on("GET /students/40000002/dashboard", signedIn(fx("student_b.html")));
  site.on("POST /graphql", (req) => {
    const b = JSON.parse(req.body);
    if (b.operationName === "GetGroups" || /GetGroups/.test(b.query || "")) {
      if (b.variables.studentId === "40000001") return json(JSON.stringify({ data: JSON.parse(fx("groups_student_a.json")) }));
      if (b.variables.studentId === "40000002") return json(JSON.stringify({ data: JSON.parse(fx("groups_student_b.json")) }));
      return json(JSON.stringify({ data: JSON.parse(fx("groups_all.json")) }));
    }
    return json('{"data":{}}');
  });
  vi.resetModules();
});

afterEach(async () => {
  await site.stop();
  fs.rmSync(dir, { recursive: true, force: true });
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

async function api() {
  const { ParentSquareApi } = await import("../src/api.js");
  return new ParentSquareApi();
}
const rosterReqs = () => site.count("GET /students/40000001/dashboard") + site.count("GET /students/40000002/dashboard");

describe("roster cache", () => {
  test("cold list_students builds and saves the roster; warm reads it with no requests", async () => {
    const a = await api();
    const cold = await a.listStudents();
    expect(cold.roster.source).toBe("rebuilt");
    expect(cold.students.map((s: any) => s.name.split(" ")[0]).sort()).toEqual(["StudentA", "StudentB"]);
    expect(fs.statSync(process.env.PARENTSQUARE_ROSTER_FILE!).mode & 0o777).toBe(0o600);
    const n = site.requests.length;
    const b = await api(); // new process: reads disk
    const warm = await b.listStudents();
    expect(warm.roster.source).toBe("cache");
    expect(site.requests.length).toBe(n);
    const forced = await b.listStudents(true);
    expect(forced.roster.source).toBe("rebuilt");
    expect(site.requests.length).toBeGreaterThan(n);
  });

  test("warm tagging adds no requests; posts are tagged with children", async () => {
    const a = await api();
    const first: any = await a.listPosts({ schoolId: 10001, includeText: false });
    expect(rosterReqs()).toBe(2);
    expect(first.posts.every((p: any) => Array.isArray(p.students))).toBe(true);
    const b = await api();
    b.beginCall();
    const before = site.requests.length;
    await b.listPosts({ schoolId: 10001, includeText: false });
    expect(site.requests.length - before).toBe(1);
  });

  test("stale roster (older than max age) is rebuilt", async () => {
    const a = await api();
    await a.listStudents();
    const p = process.env.PARENTSQUARE_ROSTER_FILE!;
    const f = JSON.parse(fs.readFileSync(p, "utf8"));
    for (const e of Object.values<any>(f.entries)) e.fetchedAt = new Date(Date.now() - 8 * 86400000).toISOString();
    fs.writeFileSync(p, JSON.stringify(f));
    const b = await api();
    expect((await b.listStudents()).roster.source).toBe("rebuilt");
  });

  test("unknown class on an unmatched item triggers exactly one refresh, then stays warm", async () => {
    const a = await api();
    await a.listStudents();
    // simulate a roster that lost StudentA's class
    const p = process.env.PARENTSQUARE_ROSTER_FILE!;
    const f = JSON.parse(fs.readFileSync(p, "utf8"));
    for (const e of Object.values<any>(f.entries)) for (const s of e.students) if (s.id === 40000001) s.classes = [];
    fs.writeFileSync(p, JSON.stringify(f));
    site.on("GET /schools/10001/feeds", () => html(feedWith([["KINDERGARTEN-01-TEACHER-A"], ["EXAMPLE ELEMENTARY"]])));
    const b = await api();
    b.beginCall();
    const before = rosterReqs();
    const r1: any = await b.listPosts({ schoolId: 10001, includeText: false });
    expect(rosterReqs() - before).toBe(2);
    expect(r1.posts[0].students.map((s: any) => s.id)).toEqual([40000001]);
    b.beginCall();
    await b.listPosts({ schoolId: 10001, includeText: false });
    expect(rosterReqs() - before).toBe(2);
  });

  test("audience for a class neither child is in refreshes once, then is on cooldown", async () => {
    const a = await api();
    await a.listStudents();
    site.on("GET /schools/10001/feeds", () => html(feedWith([["Teacher B's Homeroom"]])));
    const b = await api();
    b.beginCall();
    const before = rosterReqs();
    const r: any = await b.listPosts({ schoolId: 10001, includeText: false });
    expect(r.posts[0].students).toEqual([]);
    expect(rosterReqs() - before).toBe(2);
    b.beginCall();
    await b.listPosts({ schoolId: 10001, includeText: false });
    expect(rosterReqs() - before).toBe(2);
    const c = await api();
    c.beginCall();
    await c.listPosts({ schoolId: 10001, includeText: false });
    expect(rosterReqs() - before).toBe(2);
    // cooldown expired -> one more refresh allowed
    const rp = process.env.PARENTSQUARE_ROSTER_FILE!;
    const rf = JSON.parse(fs.readFileSync(rp, "utf8"));
    for (const e of Object.values<any>(rf.entries)) for (const k of Object.keys(e.unknownChecked)) e.unknownChecked[k] = new Date(Date.now() - 3600_000).toISOString();
    fs.writeFileSync(rp, JSON.stringify(rf));
    const d = await api();
    d.beginCall();
    await d.listPosts({ schoolId: 10001, includeText: false });
    expect(rosterReqs() - before).toBe(4);
  });

  test("list_groups uses one unfiltered GetGroups and joins via roster; unknown group refreshes groups once", async () => {
    const a = await api();
    await a.listStudents();
    const p = process.env.PARENTSQUARE_ROSTER_FILE!;
    const f = JSON.parse(fs.readFileSync(p, "utf8"));
    for (const e of Object.values<any>(f.entries)) for (const s of e.students) s.groups = [];
    fs.writeFileSync(p, JSON.stringify(f));
    const b = await api();
    b.beginCall();
    const before = site.requests.length;
    const g: any = await b.listGroups(10001);
    expect(g.groups[0].students.map((s: any) => s.id)).toEqual([40000002]);
    const made = site.requests.slice(before);
    expect(made.filter((r) => r.path === "/graphql").length).toBe(3); // 1 unfiltered + 2 per student
    b.beginCall();
    const n2 = site.requests.length;
    await b.listGroups(10001);
    expect(site.requests.length - n2).toBe(1);
  });
});
