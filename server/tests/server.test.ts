import { describe, test, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { MockSite, standardRoutes, tempDir } from "./helpers.js";

const fx = (f: string) => fs.readFileSync(path.resolve(__dirname, "../fixtures/live", f), "utf8");
const html = (body: string) => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body });
const json = (body: unknown) => ({ status: 200, headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const data = (f: string) => ({ data: JSON.parse(fx(f)) });

let site: MockSite;
let dir: string;
let client: Client;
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
  const signedIn = (body: string, type = "text/html; charset=utf-8") => (req: any) =>
    String(req.headers.cookie || "").includes("ps_r=") ? { status: 200, headers: { "content-type": type }, body } : { status: 302, headers: { location: "/signin" } };
  site.on("GET /schools/10001/feeds", signedIn(fx("feeds_p1.html")));
  site.on("GET /sections/50000001/feeds", signedIn(fx("section_a_feeds.html")));
  site.on("GET /students/40000001/dashboard", signedIn(fx("student_a.html")));
  site.on("GET /students/40000002/dashboard", signedIn(fx("student_b.html")));
  site.on("GET /feeds/70000004", signedIn(fx("post_detail.html")));
  site.on("GET /feeds/70000001", signedIn(fx("event_detail.html")));
  site.on("GET /feeds/70000002", signedIn(fx("signup_detail.html")));
  site.on("GET /schools/10001/sign_ups", signedIn(fx("sign_ups.html")));
  site.on("GET /schools/10001/feeds/photos", signedIn(fx("photos.html")));
  site.on("GET /schools/10001/feeds/files", signedIn(fx("files.html")));
  site.on("GET /schools/10001/notices", signedIn(fx("notices.html")));
  site.on("GET /schools/10001/calendars.ics", signedIn(fx("calendars.ics"), "text/calendar"));
  site.on("GET /api/v2/schools/10001/directory", signedIn(fx("directory.json"), "application/json"));
  for (const src of ["district", "school", "class", "group"]) {
    site.on("GET /schools/10001/" + src + "-events", () => {
      const cal = JSON.parse(fx("calendar-events.json"));
      return json(Array.isArray(cal[src]) ? cal[src] : []);
    });
  }
  site.on("POST /graphql", (req) => {
    const b = JSON.parse(req.body);
    const op = b.operationName;
    if (op === "GetGroups") {
      if (b.variables.studentId === "40000001") return json(data("groups_student_a.json"));
      if (b.variables.studentId === "40000002") return json(data("groups_student_b.json"));
      return json(data("groups_all.json"));
    }
    if (op === "DirectMessageThreadList")
      return json({ data: { directMessageThreadList: { currentPage: 1, hasNextPage: false, threads: [
        { id: 1, chatThreadId: 11, name: "Teacher A", isRead: false, lastMessageAt: "2026-12-10T10:00:00Z", lastMessagePreview: "Hello   there", messagesCount: 2, participantsCount: 2 },
        { id: 2, chatThreadId: 12, name: "Office", isRead: true, lastMessageAt: "2026-12-09T10:00:00Z", lastMessagePreview: "Reminder", messagesCount: 1, participantsCount: 3 },
      ] } } });
    if (op === "DirectMessageUnreadCount") return json({ data: { directMessageUnreadCount: 1 } });
    if (op === "DirectMessageThreadDetails") return json({ data: { directMessageThreadDetails: { id: 1, chatThreadId: 11, name: "Teacher A", participants: [] } } });
    if (op === "DirectMessageThreadMessages") return json({ data: { directMessageThreadMessages: { messages: [], hasPreviousPage: false } } });
    if (op === "DirectMessageSearchMessages") return json({ data: { directMessageSearchMessages: { messages: [], totalCount: 0 } } });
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

describe("MCP tools over in-memory transport (mocked site)", () => {
  test("lists 24 prefixed tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.length).toBe(24);
    expect(tools.every((t) => t.name.startsWith("parentsquare_"))).toBe(true);
  });

  const cases: Array<[string, Record<string, unknown>]> = [
    ["parentsquare_healthcheck", {}],
    ["parentsquare_list_schools_and_students", {}],
    ["parentsquare_list_students", {}],
    ["parentsquare_list_students", { refresh: true }],
    ["parentsquare_list_groups", { schoolId: 10001 }],
    ["parentsquare_list_posts", { schoolId: 10001 }],
    ["parentsquare_list_posts", { schoolId: 10001, includeText: false, view: "brief" }],
    ["parentsquare_list_posts", { sectionId: 50000001, schoolId: 10001 }],
    ["parentsquare_get_post", { feedId: 70000004 }],
    ["parentsquare_list_message_threads", { schoolId: 10001 }],
    ["parentsquare_list_message_threads", { schoolId: 10001, view: "brief" }],
    ["parentsquare_get_message_thread", { chatThreadId: 11, schoolId: 10001 }],
    ["parentsquare_search_messages", { query: "school", schoolId: 10001 }],
    ["parentsquare_get_unread_message_count", { schoolId: 10001 }],
    ["parentsquare_list_notices", { schoolId: 10001 }],
    ["parentsquare_get_attendance", { schoolId: 10001 }],
    ["parentsquare_list_events", { schoolId: 10001, start: "2026-11-01", end: "2027-06-01" }],
    ["parentsquare_list_events", { schoolId: 10001, view: "brief" }],
    ["parentsquare_get_event", { feedId: 70000001 }],
    ["parentsquare_get_calendar_ics", { schoolId: 10001 }],
    ["parentsquare_get_calendar_ics", { schoolId: 10001, start: "2026-12-18", end: "2026-12-31" }],
    ["parentsquare_get_calendar_ics", { schoolId: 10001, format: "raw" }],
    ["parentsquare_list_signups", { schoolId: 10001 }],
    ["parentsquare_get_signup", { feedId: 70000002 }],
    ["parentsquare_list_photos", { schoolId: 10001 }],
    ["parentsquare_list_files", { schoolId: 10001 }],
    ["parentsquare_get_directory", { schoolId: 10001 }],
  ];
  for (const [name, args] of cases) {
    test(name + " " + JSON.stringify(args), async () => {
      const r = await call(name, args);
      expect(r.error, r.text.slice(0, 300)).toBe(false);
    });
  }

  test("healthcheck reports ok with a warm session and one request", async () => {
    const before = site.requests.length;
    const r = await call("parentsquare_healthcheck");
    expect(r.data.status).toBe("ok");
    expect(site.requests.length - before).toBe(1); // GET / + redirect to the feed
    expect(r.data.credentialSources.PARENTSQUARE_PASSWORD).toBe("set");
    expect(r.text).not.toContain("pw-secret");
  });

  test("brief views return one line per item", async () => {
    const p = await call("parentsquare_list_posts", { schoolId: 10001, view: "brief" });
    expect(p.data.posts.length).toBe(10);
    expect(p.data.posts.every((x: unknown) => typeof x === "string")).toBe(true);
    const t = await call("parentsquare_list_message_threads", { schoolId: 10001, view: "brief" });
    expect(t.data.threads[0]).toContain("unread");
    const e = await call("parentsquare_list_events", { schoolId: 10001, view: "brief" });
    expect(e.data.events.every((x: unknown) => typeof x === "string")).toBe(true);
  });

  test("output is minified JSON", async () => {
    const r = await call("parentsquare_list_signups", { schoolId: 10001 });
    expect(r.text).not.toContain("\n");
  });

  test("posts are tagged with students", async () => {
    const r = await call("parentsquare_list_posts", { schoolId: 10001 });
    expect(r.data.posts.every((p: any) => Array.isArray(p.students))).toBe(true);
  });

  test("submit_login_code without a pending MFA login returns a typed error", async () => {
    const r = await call("parentsquare_submit_login_code", { code: "123456" });
    expect(r.error).toBe(true);
    expect(r.data.cause).toBe("verification_code_required");
  });

  test("errors are typed JSON with cause and step", async () => {
    const r = await call("parentsquare_get_post", { feedId: 1 });
    expect(r.error).toBe(true);
    expect(r.data).toHaveProperty("cause");
    expect(r.data).toHaveProperty("step");
  });
});
