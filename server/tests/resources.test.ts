import { describe, test, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { MockSite, standardRoutes, tempDir } from "./helpers.js";
import { parseLinks, shapeSecureDocument, groupAbsenceRows } from "../src/resources.js";

const fx = (f: string) => fs.readFileSync(path.resolve(__dirname, "../fixtures/live", f), "utf8");
const fxj = (f: string) => JSON.parse(fx(f));

describe("links / documents / attendance plus parsers", () => {
  test("parseLinks reads rows, owner, level and class/group links pages", () => {
    const p = parseLinks(fx("links.html"));
    expect(p.links.length).toBe(4);
    expect(p.links[0]).toMatchObject({ id: 80000001, title: "Sample Link One", owner: "EXAMPLE ELEMENTARY", level: "school" });
    expect(p.links.every((l) => /^https?:\/\//.test(l.url || ""))).toBe(true);
    expect(p.scopes).toEqual([
      { type: "section", id: 50000001, name: "KINDERGARTEN-01-TEACHER-A" },
      { type: "section", id: 50000002, name: "Teacher E's Homeroom" },
      { type: "group", id: 6000001, name: "Example Group A" },
    ]);
    expect(p.empty).toBeNull();
  });

  test("parseLinks reports the empty state", () => {
    const p = parseLinks(fx("links_group.html"));
    expect(p.links).toEqual([]);
    expect(p.empty).toBe("No links");
    expect(parseLinks(fx("links_section_a.html")).empty).toBe("No links");
  });

  test("shapeSecureDocument returns metadata and absolute URLs, body only when asked", () => {
    const d = fxj("secure_documents.json").data.parentSecureDocumentsView.documents[0];
    const a = shapeSecureDocument(d, false);
    expect(a).toMatchObject({ id: 90000001, title: "Field Trip Permission Form", signatureRequired: true, signed: false, studentId: 40000001 });
    expect(a.reviewAndSignUrl).toBe("https://www.parentsquare.com/student_secure_documents/90000001/secure_document_signature/new");
    expect(a.body).toBeUndefined();
    expect(shapeSecureDocument(d, true).body).toBe("Please review and sign the permission form for StudentA.");
    const b = shapeSecureDocument(fxj("secure_documents.json").data.parentSecureDocumentsView.documents[1], true);
    expect(b.viewUrl).toBe("https://www.parentsquare.com/main_secure_documents/91000002");
    expect(b.body).toBeNull();
  });

  test("groupAbsenceRows merges day and period rows by date, newest first", () => {
    const rows = groupAbsenceRows(fxj("aplus_history.json")["40000001"].data.attendancePlusStudentAbsenceHistory, fxj("aplus_day_history.json")["40000001"].data.attendanceIngestionStudentAbsenceHistory);
    expect(rows.map((r) => r.date)).toEqual(["2026-12-01", "2026-09-16"]);
    expect(rows[0]).toMatchObject({ type: "excused", reason: "Excused Absence", duration: "full_day", sisCode: "A" });
    expect(rows[0].periods).toEqual([{ period: "7", section: "SCIENCE KG-TEACHER-A", type: "excused", reason: "Excused Absence" }]);
    expect(rows[1].duration).toBe("pm");
    expect(groupAbsenceRows([], [])).toEqual([]);
  });
});

let site: MockSite;
let dir: string;
let client: Client;
let docsMode: "empty" | "populated" = "empty";
const saved: Record<string, string | undefined> = {};
const KEYS = ["PARENTSQUARE_BASE_URL", "PARENTSQUARE_EMAIL", "PARENTSQUARE_PASSWORD", "PARENTSQUARE_CACHE_FILE", "PARENTSQUARE_LOGIN_GUARD_FILE", "PARENTSQUARE_ROSTER_FILE", "PARENTSQUARE_MIN_DELAY_MS", "PARENTSQUARE_SESSION_COOKIE", "PARENTSQUARE_ENV_FILE"];

beforeAll(async () => {
  for (const k of KEYS) saved[k] = process.env[k];
  site = await new MockSite().start();
  standardRoutes(site);
  dir = tempDir();
  process.env.PARENTSQUARE_BASE_URL = site.url;
  process.env.PARENTSQUARE_EMAIL = "parent@example.com";
  process.env.PARENTSQUARE_PASSWORD = "pw-secret";
  delete process.env.PARENTSQUARE_SESSION_COOKIE;
  process.env.PARENTSQUARE_ENV_FILE = path.join(dir, "no.env");
  process.env.PARENTSQUARE_CACHE_FILE = path.join(dir, "session.json");
  process.env.PARENTSQUARE_LOGIN_GUARD_FILE = path.join(dir, "login-guard.json");
  process.env.PARENTSQUARE_ROSTER_FILE = path.join(dir, "roster.json");
  process.env.PARENTSQUARE_MIN_DELAY_MS = "0";
  const signedIn = (body: string) => (req: any) =>
    String(req.headers.cookie || "").includes("ps_r=") ? { status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body } : { status: 302, headers: { location: "/signin" } };
  const json = (body: unknown) => ({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  site.on("GET /schools/10001/feeds", signedIn(fx("feeds_p1.html")));
  site.on("GET /students/40000001/dashboard", signedIn(fx("student_a.html")));
  site.on("GET /students/40000002/dashboard", signedIn(fx("student_b.html")));
  site.on("GET /schools/10001/links", signedIn(fx("links.html")));
  site.on("GET /sections/50000001/links", signedIn(fx("links_section_a.html")));
  site.on("GET /sections/50000002/links", signedIn(fx("links_section_a.html")));
  site.on("GET /groups/6000001/links", signedIn(fx("links_group.html")));
  site.on("POST /graphql", (req) => {
    const b = JSON.parse(req.body);
    const op = b.operationName;
    const sid = String(b.variables?.studentId ?? "");
    if (op === "GetGroups") {
      if (sid === "40000001") return json(fxj("groups_student_a.json"));
      if (sid === "40000002") return json(fxj("groups_student_b.json"));
      return json(fxj("groups_all.json"));
    }
    if (op === "ParentSecureDocumentsView") {
      expect(b.variables.input.language).toBeTruthy();
      if (docsMode === "empty") return json({ data: { parentSecureDocumentsView: { documents: [], instituteFilterOptions: [], studentFilterOptions: [] } } });
      return json(fxj("secure_documents.json"));
    }
    if (op === "attendancePlusSchoolYearList") return json(fxj("aplus_years.json")[sid] ?? { data: { attendancePlusSchoolYearList: [] } });
    if (op === "AttendancePlusStudentProfile") {
      if (b.variables.schoolYearId === 1001) {
        const p = structuredClone(fxj("aplus_profile.json")[sid]);
        p.data.attendancePlusStudentProfile.daysAbsent = 9;
        return json(p);
      }
      return json(fxj("aplus_profile.json")[sid] ?? { data: { attendancePlusStudentProfile: null } });
    }
    if (op === "attendancePlusStudentAttendanceCalendar") return json(fxj("aplus_day_history.json")[sid] ?? { data: {} });
    if (op === "attendancePlusStudentAbsenceHistory") return json(fxj("aplus_history.json")[sid] ?? { data: {} });
    return json({ data: {} });
  });
  vi.resetModules();
  const { createServer } = await import("../src/index.js");
  const server = createServer();
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
});

afterAll(async () => {
  await client.close();
  await site.stop();
  fs.rmSync(dir, { recursive: true, force: true });
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const r: any = await client.callTool({ name, arguments: args });
  return { error: !!r.isError, text: r.content[0].text as string, data: JSON.parse(r.content[0].text) };
}

describe("new tools over in-memory transport (mocked site)", () => {
  test("list_links reads only the school page by default and tags links with all students", async () => {
    const before = site.count("GET /schools/10001/links");
    const r = await call("parentsquare_list_links", { schoolId: 10001 });
    expect(r.error, r.text).toBe(false);
    expect(site.count("GET /schools/10001/links") - before).toBe(1);
    expect(site.count("GET /groups/6000001/links")).toBe(0);
    expect(r.data.count).toBe(4);
    expect(r.data.links.every((l: any) => l.scope === "school" && l.students.length === 2)).toBe(true);
    expect(r.data.classAndGroupLinkPages.map((s: any) => s.id)).toEqual([50000001, 50000002, 6000001]);
  });

  test("list_links includeClassesAndGroups reads each class/group page", async () => {
    const r = await call("parentsquare_list_links", { schoolId: 10001, includeClassesAndGroups: true });
    expect(r.error, r.text).toBe(false);
    expect(r.data.scopes.map((s: any) => [s.type, s.count, s.note ?? null])).toEqual([
      ["school", 4, null],
      ["section", 0, "No links"],
      ["section", 0, "No links"],
      ["group", 0, "No links"],
    ]);
    expect(r.data.classAndGroupLinkPages).toBeUndefined();
  });

  test("list_links with sectionId / groupId reads one page and tags that class/group's students", async () => {
    const s = await call("parentsquare_list_links", { sectionId: 50000001 });
    expect(s.error, s.text).toBe(false);
    expect(s.data.scopes[0]).toMatchObject({ type: "section", id: 50000001, count: 0 });
    const g = await call("parentsquare_list_links", { groupId: 6000001 });
    expect(g.error, g.text).toBe(false);
    expect(g.data.scopes[0]).toMatchObject({ type: "group", id: 6000001 });
  });

  test("list_documents on an empty account", async () => {
    docsMode = "empty";
    const r = await call("parentsquare_list_documents", { schoolId: 10001 });
    expect(r.error, r.text).toBe(false);
    expect(r.data.count).toBe(0);
    expect(r.data.nextOffset).toBeNull();
    expect(r.data.note).toContain("No documents");
  });

  test("list_documents returns metadata, URLs, student tags, filters and paging", async () => {
    docsMode = "populated";
    const r = await call("parentsquare_list_documents", { schoolId: 10001 });
    expect(r.error, r.text).toBe(false);
    expect(r.data.count).toBe(3);
    expect(r.data.counts).toEqual({ total: 3, pendingSignature: 1, signed: 1 });
    const [a, b, c] = r.data.documents;
    expect(a.students).toEqual([{ id: 40000001, name: "StudentA" }]);
    expect(b.students).toEqual([{ id: 40000002, name: "StudentB" }]);
    expect(c.students.length).toBe(2); // no student on the document: applies to all children
    expect(a.body).toBeUndefined();
    const p = await call("parentsquare_list_documents", { schoolId: 10001, status: "pending" });
    expect(p.data.documents.map((d: any) => d.id)).toEqual([90000001]);
    const s = await call("parentsquare_list_documents", { schoolId: 10001, status: "signed", includeBody: true });
    expect(s.data.documents.map((d: any) => d.id)).toEqual([90000002]);
    const pg = await call("parentsquare_list_documents", { schoolId: 10001, limit: 2 });
    expect(pg.data.count).toBe(2);
    expect(pg.data.nextOffset).toBe(2);
    const pg2 = await call("parentsquare_list_documents", { schoolId: 10001, limit: 2, offset: 2 });
    expect(pg2.data.count).toBe(1);
    expect(pg2.data.nextOffset).toBeNull();
  });

  test("get_attendance_plus returns every student with summary and grouped history", async () => {
    const before = site.requests.filter((x) => x.path === "/graphql").length;
    const r = await call("parentsquare_get_attendance_plus", { schoolId: 10001 });
    expect(r.error, r.text).toBe(false);
    expect(r.data.count).toBe(2);
    const [a, b] = r.data.students;
    expect(a.summary).toMatchObject({ daysEnrolled: 76, daysAbsent: 4, attendanceRate: 95, mostMissedDaysOfWeek: ["tuesday"] });
    expect(a.schoolYear.name).toBe("2026 - 2027");
    expect(a.absenceDays).toBe(2);
    expect(a.history[0].periods.length).toBe(1);
    expect(b.schoolYears.length).toBe(2);
    expect(b.history[0]).toMatchObject({ date: "2026-10-05", type: "unexcused" });
    expect(site.requests.filter((x) => x.path === "/graphql").length - before).toBeLessThanOrEqual(8);
  });

  test("get_attendance_plus can pick a school year and skip history", async () => {
    const r = await call("parentsquare_get_attendance_plus", { schoolId: 10001, schoolYearId: 1001, includeHistory: false });
    expect(r.error, r.text).toBe(false);
    const b = r.data.students.find((s: any) => s.studentId === 40000002);
    expect(b.schoolYear.id).toBe(1001);
    expect(b.summary.daysAbsent).toBe(9);
    expect(b.history).toBeUndefined();
  });
});
