// Live, READ-ONLY smoke test. Starts the built MCP server over stdio and calls each tool once.
// Reads credentials from env or ./.env (PARENTSQUARE_EMAIL + PARENTSQUARE_PASSWORD, or PARENTSQUARE_SESSION_COOKIE).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(here, "..", "dist", "index.js")],
  cwd: path.join(here, ".."),
  env: { ...process.env },
  stderr: "pipe",
});
const client = new Client({ name: "parentsquare-mcp-live-test", version: "0.1.0" });
await client.connect(transport);
const { tools } = await client.listTools();
console.log(`Server exposes ${tools.length} tools: ${tools.map((t) => t.name).join(", ")}\n`);

const results = [];
async function call(name, args = {}) {
  const t0 = Date.now();
  try {
    const r = await client.callTool({ name, arguments: args });
    const text = r.content?.map((c) => c.text).join("\n") ?? "";
    if (r.isError) {
      results.push({ tool: name, status: "FAIL", info: text.slice(0, 200) });
      return null;
    }
    const data = JSON.parse(text);
    results.push({ tool: name, status: "PASS", info: summarize(name, data), ms: Date.now() - t0 });
    return data;
  } catch (e) {
    results.push({ tool: name, status: "FAIL", info: String(e?.message || e).slice(0, 200) });
    return null;
  }
}
function summarize(name, d) {
  if (d == null) return "";
  if (Array.isArray(d)) return `${d.length} items`;
  const parts = [];
  for (const k of ["count", "totalCount", "staffCount", "unread"]) if (d[k] !== undefined && d[k] !== null) parts.push(`${k}=${d[k]}`);
  for (const k of ["posts", "threads", "messages", "events", "signups", "items", "absenceReports", "notices", "students", "hits"])
    if (Array.isArray(d[k])) parts.push(`${k}:${d[k].length}`);
  if (d.title) parts.push(`title="${String(d.title).slice(0, 50)}"`);
  if (d.signup) parts.push(`signupItems=${d.signup.totalItems}`);
  if (d.kind) parts.push(`kind=${d.kind}`);
  if (d.coverage) parts.push(`coverage=${d.coverage.firstStart}..${d.coverage.lastStart} total=${d.coverage.totalEvents}`);
  if (d.filter && (d.filter.start || d.filter.end)) parts.push(`filter=${d.filter.start}..${d.filter.end}`);
  if (d.ics !== undefined) parts.push(`rawBytes=${d.bytes}`);
  if (d.events?.length && d.events[0]?.summary !== undefined && d.coverage) {
    const ss = d.events.map((e) => String(e.start).slice(0, 10)).sort();
    parts.push(`returned=${ss[0]}..${ss[ss.length - 1]}`);
  }
  if (d.note && !d.count) parts.push(`note="${String(d.note).slice(0, 80)}"`);
  return parts.join(" ");
}

const ov = await call("parentsquare_list_schools_and_students");
const schoolId = ov?.schools?.[0]?.id;
const posts = await call("parentsquare_list_posts", { schoolId, page: 1 });
const firstPost = posts?.posts?.[0]?.id;
const eventPost = posts?.posts?.find((p) => p.kind === "event")?.id;
if (firstPost) await call("parentsquare_get_post", { feedId: firstPost });
else results.push({ tool: "parentsquare_get_post", status: "SKIP", info: "no post id" });
const threads = await call("parentsquare_list_message_threads", { schoolId });
const ctid = threads?.threads?.[0]?.chatThreadId;
if (ctid) await call("parentsquare_get_message_thread", { chatThreadId: ctid });
else results.push({ tool: "parentsquare_get_message_thread", status: "SKIP", info: "no thread" });
await call("parentsquare_get_unread_message_count", { schoolId });
await call("parentsquare_search_messages", { query: "school", schoolId });
await call("parentsquare_list_notices", { schoolId });
await call("parentsquare_get_attendance", { schoolId });
const iso = (d) => d.toISOString().slice(0, 10);
const now = new Date();
const ev = await call("parentsquare_list_events", { schoolId, start: iso(new Date(now.getTime() - 14 * 86400000)), end: iso(new Date(now.getTime() + 30 * 86400000)) });
const evId = eventPost || ev?.events?.find((e) => e.id && e.origin === "parentsquare")?.id;
if (evId) await call("parentsquare_get_event", { feedId: evId });
else results.push({ tool: "parentsquare_get_event", status: "SKIP", info: "no event id" });
const su = await call("parentsquare_list_signups", { schoolId });
const suId = su?.signups?.[0]?.id || posts?.posts?.find((p) => p.kind === "signup")?.id;
if (suId) await call("parentsquare_get_signup", { feedId: suId });
else results.push({ tool: "parentsquare_get_signup", status: "SKIP", info: "no sign-up id" });
await call("parentsquare_list_photos", { schoolId });
await call("parentsquare_list_files", { schoolId });
await call("parentsquare_get_directory", { schoolId });
await call("parentsquare_get_calendar_ics", { schoolId });
await call("parentsquare_get_calendar_ics", { schoolId, start: iso(new Date(now.getTime() - 14 * 86400000)), end: iso(new Date(now.getTime() + 30 * 86400000)) });
await call("parentsquare_get_calendar_ics", { schoolId, format: "raw" });

// ---- 0.6.0: links, documents, Attendance Plus ----
{
  const lk = await call("parentsquare_list_links", { schoolId });
  if (lk) results[results.length - 1].info += " tagged=" + lk.links.every((l) => Array.isArray(l.students)) + " classOrGroupPages=" + (lk.classAndGroupLinkPages || []).length;
  const lka = await call("parentsquare_list_links", { schoolId, includeClassesAndGroups: true });
  if (lka) results[results.length - 1].info += " scopes=" + lka.scopes.map((x) => x.type + ":" + x.count).join(",");
  const dc = await call("parentsquare_list_documents", { schoolId });
  if (dc) results[results.length - 1].info += " counts=" + JSON.stringify(dc.counts);
  const ap = await call("parentsquare_get_attendance_plus", { schoolId });
  if (ap)
    results[results.length - 1].info +=
      " " + ap.students.map((s) => "year=" + (s.schoolYear?.name ?? "-") + " absent=" + s.summary?.daysAbsent + " rate=" + s.summary?.attendanceRate + " absenceDays=" + s.absenceDays).join(" | ");
  const aps = await call("parentsquare_get_attendance_plus", { schoolId, includeHistory: false });
  if (aps) results[results.length - 1].info += " historyOmitted=" + aps.students.every((s) => s.history === undefined);
}

// ---- students (list_students), scope labels, sign-up counts ----
const ls = await call("parentsquare_list_students");
if (ls) results[results.length - 1].info = ls.students.map((s) => `${s.name} (${s.grade}): classes=${s.classes.map((c) => c.name).join("/") || "-"} groups=${s.groups.map((g) => g.name).join("/") || "-"}`).join(" | ");
const scopesOf = (arr) => {
  const m = {};
  for (const x of arr || []) m[x.scope] = (m[x.scope] || 0) + 1;
  return Object.entries(m).map(([k, v]) => `${k}=${v}`).join(", ");
};
const evRange = { start: iso(new Date(now.getTime() - 45 * 86400000)), end: iso(new Date(now.getTime() + 180 * 86400000)) };
for (const [tool, base, key] of [
  ["parentsquare_list_posts", { schoolId, includeText: false }, "posts"],
  ["parentsquare_list_events", { schoolId, ...evRange }, "events"],
  ["parentsquare_list_signups", { schoolId }, "signups"],
  ["parentsquare_list_photos", { schoolId }, "items"],
  ["parentsquare_list_files", { schoolId }, "items"],
]) {
  const all = await call(tool, base);
  const r = results[results.length - 1];
  const labelled = !!all && (all[key] || []).every((x) => typeof x.scope === "string");
  if (all) r.info = `count=${all.count} scopes: ${scopesOf(all[key])}`;
  if (all && !labelled) r.status = "FAIL", (r.info += " | missing scope labels");
}
const toolsNow = (await client.listTools()).tools;
const withStudent = toolsNow.filter((t) => t.inputSchema?.properties && ("student" in t.inputSchema.properties || (t.name === "parentsquare_get_attendance" && "studentId" in t.inputSchema.properties))).map((t) => t.name);
results.push({ tool: "no student filter params", status: withStudent.length === 0 ? "PASS" : "FAIL", info: withStudent.join(", ") || "no tool accepts student" });
// sign-up structured counts
if (su) {
  const ok = su.signups.every((x) => x.counts && typeof x.counts.items === "number");
  results.push({ tool: "list_signups counts", status: ok ? "PASS" : "FAIL", info: su.signups.map((x) => `${x.id}: badge=${x.summary} counts=${JSON.stringify(x.counts)}`).join(" | ") });
}


// ---- 0.4.0: students tags, list_groups, no studentId params, roster cold vs warm request counts ----
{
  const tagged = (arr) => (arr || []).every((x) => Array.isArray(x.students) && x.students.every((s) => s && typeof s.id === "number" && typeof s.name === "string"));
  const tally = (arr) => {
    const m = {};
    for (const x of arr || []) { const k = (x.students || []).map((s) => (s.name || "").split(" ")[0]).sort().join("+") || "none"; m[k] = (m[k] || 0) + 1; }
    return Object.entries(m).map(([k, v]) => k + "=" + v).join(", ");
  };
  for (const [tool, args, key] of [
    ["parentsquare_list_posts", { schoolId, includeText: false }, "posts"],
    ["parentsquare_list_events", { schoolId, ...evRange }, "events"],
    ["parentsquare_list_signups", { schoolId }, "signups"],
    ["parentsquare_list_photos", { schoolId }, "items"],
    ["parentsquare_list_files", { schoolId }, "items"],
    ["parentsquare_get_attendance", { schoolId }, "absenceReports"],
    ["parentsquare_list_groups", { schoolId }, "groups"],
  ]) {
    const d = await call(tool, args);
    const r = results[results.length - 1];
    if (d) {
      const ok = tagged(d[key]) && (d[key] || []).length > 0 ? (d[key] || []).every((x) => x.students.length > 0 || tool === "parentsquare_list_groups") : tagged(d[key]);
      r.tool = tool + " (students)";
      r.info = "count=" + (d[key] || []).length + " students: " + tally(d[key]);
      if (!tagged(d[key])) { r.status = "FAIL"; r.info += " | missing students[]"; }
    }
  }
  if (firstPost) { const d = await call("parentsquare_get_post", { feedId: firstPost, schoolId }); if (d) { results[results.length - 1].tool = "get_post (students)"; results[results.length - 1].info = "scope=" + d.scope + " students: " + tally([d]); if (!Array.isArray(d.students)) results[results.length - 1].status = "FAIL"; } }
  if (suId) { const d = await call("parentsquare_get_signup", { feedId: suId, schoolId }); if (d) { results[results.length - 1].tool = "get_signup (students)"; results[results.length - 1].info = "scope=" + d.scope + " students: " + tally([d]); if (!Array.isArray(d.students)) results[results.length - 1].status = "FAIL"; } }
  const allTools = (await client.listTools()).tools;
  const bad = allTools.filter((t) => Object.keys(t.inputSchema?.properties || {}).some((k) => /^(student|studentId|student_id)$/i.test(k))).map((t) => t.name);
  results.push({ tool: "no student/studentId params", status: bad.length ? "FAIL" : "PASS", info: bad.join(", ") || allTools.length + " tools checked" });
  results.push({ tool: "list_groups registered", status: allTools.some((t) => t.name === "parentsquare_list_groups") ? "PASS" : "FAIL", info: "" });
  const ls2 = await call("parentsquare_list_students");
  if (ls2) { results[results.length - 1].tool = "list_students (roster cache)"; results[results.length - 1].info = "source=" + ls2.roster?.source + " fetchedAt=" + ls2.roster?.fetchedAt; if (ls2.roster?.source !== "cache") results[results.length - 1].status = "FAIL"; }
}
await client.close();

// cold vs warm request counts, each in fresh server processes with a throwaway roster file
{
  const fs = await import("node:fs");
  const os = await import("node:os");
  const dc = await import("node:diagnostics_channel");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "psq-roster-test-"));
  const reqlog = path.join(tmp, "reqlog.mjs");
  fs.writeFileSync(reqlog, "import dc from 'node:diagnostics_channel';\ndc.subscribe('undici:request:headers', ({ request }) => { try { const u = new URL(request.path, request.origin); process.stderr.write('REQ ' + request.method + ' ' + u.pathname + '\\n'); } catch {} });\n");
  async function runCalls(rosterFile, calls) {
    const t = new StdioClientTransport({ command: process.execPath, args: ["--import", reqlog, path.join(here, "..", "dist", "index.js")], cwd: path.join(here, ".."), env: { ...process.env, PARENTSQUARE_ROSTER_FILE: rosterFile }, stderr: "pipe" });
    let log = "";
    t.stderr.on("data", (d) => (log += d.toString()));
    const c = new Client({ name: "roster-count", version: "0" });
    await c.connect(t);
    const out = [];
    for (const [name, args] of calls) {
      const before = log.split("\n").filter((l) => l.startsWith("REQ ")).length;
      const res = await c.callTool({ name, arguments: args });
      await new Promise((r) => setTimeout(r, 150));
      const made = log.split("\n").filter((l) => l.startsWith("REQ ")).slice(before);
      out.push({ name, n: made.length, login: made.some((l) => l.includes("/signin") || l.includes("POST /sessions")), error: !!res.isError });
    }
    await c.close();
    return out;
  }
  const sid = schoolId;
  const calls = [
    ["parentsquare_list_posts", { schoolId: sid, includeText: false }],
    ["parentsquare_list_posts", { schoolId: sid, page: 2, includeText: false }],
    ["parentsquare_list_events", { schoolId: sid }],
    ["parentsquare_list_signups", { schoolId: sid }],
    ["parentsquare_list_photos", { schoolId: sid }],
    ["parentsquare_list_files", { schoolId: sid }],
    ["parentsquare_get_attendance", { schoolId: sid }],
    ["parentsquare_list_groups", { schoolId: sid }],
    ["parentsquare_get_calendar_ics", { schoolId: sid }],
    ["parentsquare_list_message_threads", { schoolId: sid }],
    ["parentsquare_list_students", {}],
  ];
  // 0.3.0 baseline request counts per default call (warm session)
  const baseline = { list_posts: 1, list_events: 4, list_signups: 1, list_photos: 1, list_files: 1, get_attendance: 3, list_groups: 1, get_calendar_ics: 1, list_message_threads: 1, list_students: 0 };
  try {
    const coldFile = path.join(tmp, "cold.json");
    const cold = await runCalls(coldFile, calls);
    const warmFile = path.join(tmp, "warm.json");
    fs.copyFileSync(coldFile, warmFile);
    const warm = await runCalls(warmFile, calls);
    const coldStr = cold.map((x) => x.name + "=" + x.n).join(", ");
    const warmStr = warm.map((x) => x.name + "=" + x.n).join(", ");
    results.push({ tool: "roster cold request counts", status: cold.every((x) => !x.error) ? "PASS" : "FAIL", info: coldStr });
    const mism = warm.filter((x, i) => baseline[x.name] !== undefined && !(i === 1 && x.name === "parentsquare_list_posts") && x.n !== baseline[x.name]);
    results.push({ tool: "roster warm = 0.3.0 counts", status: mism.length ? "FAIL" : "PASS", info: warmStr + (mism.length ? " | mismatch: " + mism.map((x) => x.name).join(",") : "") });
    results.push({ tool: "cold builds roster once", status: cold[0].n > warm[0].n && fs.existsSync(coldFile) ? "PASS" : "FAIL", info: "first list_posts cold=" + cold[0].n + " warm=" + warm[0].n });
    // refresh path: drop StudentB's group from the roster; list_groups should refresh groups once, then stay warm
    const f = JSON.parse(fs.readFileSync(warmFile, "utf8"));
    for (const e of Object.values(f.entries)) for (const s of e.students) s.groups = [];
    fs.writeFileSync(warmFile, JSON.stringify(f));
    const ref = await runCalls(warmFile, [["parentsquare_list_groups", { schoolId: sid }], ["parentsquare_list_groups", { schoolId: sid }]]);
    const after = JSON.parse(fs.readFileSync(warmFile, "utf8"));
    const restored = Object.values(after.entries).some((e) => e.students.some((s) => s.groups.length > 0));
    results.push({ tool: "unknown group -> one refresh", status: ref[0].n > ref[1].n && ref[1].n === 1 && restored ? "PASS" : "FAIL", info: "after delete: list_groups=" + ref[0].n + " requests, next call=" + ref[1].n + ", group restored=" + restored });
  } catch (e) {
    results.push({ tool: "roster cold/warm check", status: "FAIL", info: String(e?.message || e).slice(0, 200) });
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log("Tool".padEnd(28) + "Status  Details");
for (const r of results) console.log(r.tool.padEnd(28) + r.status.padEnd(8) + (r.info || ""));
const failed = results.filter((r) => r.status === "FAIL").length;
console.log(`\n${results.filter((r) => r.status === "PASS").length} passed, ${failed} failed, ${results.filter((r) => r.status === "SKIP").length} skipped`);
process.exit(failed ? 1 : 0);
