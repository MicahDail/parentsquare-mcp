import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { MockSite, standardRoutes, tempDir, SIGNIN_HTML, FEED_HTML } from "./helpers.js";

let site: MockSite;
let dir: string;
const ENV_KEYS = [
  "PARENTSQUARE_BASE_URL", "PARENTSQUARE_EMAIL", "PARENTSQUARE_PASSWORD", "PARENTSQUARE_SESSION_COOKIE", "PARENTSQUARE_CACHE_FILE",
  "PARENTSQUARE_LOGIN_GUARD_FILE", "PARENTSQUARE_MIN_DELAY_MS", "PARENTSQUARE_TIMEOUT_MS", "PARENTSQUARE_LOGIN_BACKOFF_MIN",
  "PARENTSQUARE_MAX_429_RETRIES", "PARENTSQUARE_MAX_RETRY_AFTER_MS",
];
const saved: Record<string, string | undefined> = {};

async function client() {
  const mod = await import("../src/http.js");
  return new mod.ParentSquareClient();
}

beforeEach(async () => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  site = await new MockSite().start();
  standardRoutes(site);
  dir = tempDir();
  process.env.PARENTSQUARE_BASE_URL = site.url;
  process.env.PARENTSQUARE_EMAIL = "parent@example.com";
  process.env.PARENTSQUARE_PASSWORD = "pw-secret";
  delete process.env.PARENTSQUARE_SESSION_COOKIE;
  process.env.PARENTSQUARE_CACHE_FILE = path.join(dir, "session.json");
  process.env.PARENTSQUARE_LOGIN_GUARD_FILE = path.join(dir, "login-guard.json");
  process.env.PARENTSQUARE_MIN_DELAY_MS = "0";
  vi.resetModules();
});

afterEach(async () => {
  await site.stop();
  fs.rmSync(dir, { recursive: true, force: true });
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("cookie jar", () => {
  test("stores, deletes expired, parses header, serializes", async () => {
    const { CookieJar } = await import("../src/http.js");
    const jar = new CookieJar();
    jar.setFromHeader("a=1; b=2");
    expect(jar.header()).toBe("a=1; b=2");
    jar.absorb({ headers: { getSetCookie: () => ["c=3; Path=/", "a=; Max-Age=0", "b=; expires=Thu, 01 Jan 1970 00:00:00 GMT", "novalue"] } } as any);
    expect(jar.names().sort()).toEqual(["c"]);
    const j2 = new CookieJar();
    j2.loadJSON(jar.toJSON());
    expect(j2.size).toBe(1);
    j2.clear();
    expect(j2.size).toBe(0);
    const j3 = new CookieJar();
    j3.absorb({ headers: {} } as any);
    expect(j3.size).toBe(0);
    j3.setFromHeader("novalue");
    expect(j3.size).toBe(0);
  });
});

describe("login and session", () => {
  test("logs in lazily on first request, caches session with account binding (mode 600)", async () => {
    const c = await client();
    expect(site.requests.length).toBe(0);
    const r = await c.request("GET", "/schools/10001/feeds");
    expect(r.status).toBe(200);
    expect(site.count("POST /sessions")).toBe(1);
    expect(c.sessionSource).toBe("login");
    const cache = JSON.parse(fs.readFileSync(process.env.PARENTSQUARE_CACHE_FILE!, "utf8"));
    expect(cache.account).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(cache)).not.toContain("pw-secret");
    expect(fs.statSync(process.env.PARENTSQUARE_CACHE_FILE!).mode & 0o777).toBe(0o600);
  });

  test("a second client reuses the cached session without logging in", async () => {
    await (await client()).request("GET", "/schools/10001/feeds");
    const c2 = await client();
    await c2.request("GET", "/schools/10001/feeds");
    expect(site.count("POST /sessions")).toBe(1);
    expect(c2.sessionSource).toBe("cache");
  });

  test("concurrent first calls share one login", async () => {
    const c = await client();
    await Promise.all([c.request("GET", "/schools/10001/feeds"), c.request("GET", "/schools/10001/feeds"), c.ensureSession()]);
    expect(site.count("POST /sessions")).toBe(1);
  });

  test("changed password drops the cached session and logs in again", async () => {
    await (await client()).request("GET", "/schools/10001/feeds");
    process.env.PARENTSQUARE_PASSWORD = "pw-secret";
    standardRoutes(site, { password: "new-pw" });
    process.env.PARENTSQUARE_PASSWORD = "new-pw";
    const c2 = await client();
    await c2.request("GET", "/schools/10001/feeds");
    expect(site.count("POST /sessions")).toBe(2);
    expect(c2.sessionSource).toBe("login");
  });

  test("changed email drops the cached session", async () => {
    await (await client()).request("GET", "/schools/10001/feeds");
    process.env.PARENTSQUARE_EMAIL = "other@example.com";
    await (await client()).request("GET", "/schools/10001/feeds");
    expect(site.count("POST /sessions")).toBe(2);
  });

  test("session expiry (redirect to /signin) triggers exactly one re-login", async () => {
    const c = await client();
    await c.request("GET", "/schools/10001/feeds");
    let expired = true;
    site.on("GET /schools/10001/feeds", (req) => {
      if (expired) {
        expired = false;
        return { status: 302, headers: { location: "/signin" } };
      }
      return String(req.headers.cookie || "").includes("ps_r=") ? { status: 200, headers: { "content-type": "text/html" }, body: FEED_HTML } : { status: 302, headers: { location: "/signin" } };
    });
    const r = await c.request("GET", "/schools/10001/feeds");
    expect(r.status).toBe(200);
    expect(site.count("POST /sessions")).toBe(2);
  });

  test("still signed out after re-login -> session_expired, no loop", async () => {
    const c = await client();
    await c.request("GET", "/schools/10001/feeds");
    site.on("GET /schools/10001/feeds", () => ({ status: 302, headers: { location: "/signin" } }));
    await expect(c.request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ cause: "session_expired" });
    expect(site.count("POST /sessions")).toBe(2);
  });

  test("signed-out HTML page (login form) is treated as expiry", async () => {
    const c = await client();
    await c.request("GET", "/schools/10001/feeds");
    let first = true;
    site.on("GET /x", () => {
      if (first) {
        first = false;
        return { status: 200, headers: { "content-type": "text/html" }, body: SIGNIN_HTML };
      }
      return { status: 200, headers: { "content-type": "text/html" }, body: FEED_HTML };
    });
    const r = await c.request("GET", "/x");
    expect(r.body).toBe(FEED_HTML);
    expect(site.count("POST /sessions")).toBe(2);
  });

  test("env session cookie is used first; expiry without password is reported", async () => {
    delete process.env.PARENTSQUARE_EMAIL;
    delete process.env.PARENTSQUARE_PASSWORD;
    process.env.PARENTSQUARE_SESSION_COOKIE = "ps_r=r1; ps_s=s1";
    const c = await client();
    await c.request("GET", "/schools/10001/feeds");
    expect(c.sessionSource).toBe("env_cookie");
    site.on("GET /schools/10001/feeds", () => ({ status: 302, headers: { location: "/signin" } }));
    await expect(c.request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ cause: "session_expired" });
  });

  test("no credentials -> credential_missing", async () => {
    delete process.env.PARENTSQUARE_EMAIL;
    delete process.env.PARENTSQUARE_PASSWORD;
    const c = await client();
    await expect(c.request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ cause: "credential_missing" });
    expect(site.requests.length).toBe(0);
  });
});

describe("failed login backoff", () => {
  test("rejected credentials are persisted and further attempts are paused without contacting /sessions", async () => {
    process.env.PARENTSQUARE_PASSWORD = "wrong-password";
    const c = await client();
    await expect(c.request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ cause: "credential_rejected" });
    expect(site.count("POST /sessions")).toBe(1);
    const guard = JSON.parse(fs.readFileSync(process.env.PARENTSQUARE_LOGIN_GUARD_FILE!, "utf8"));
    expect(guard.failures).toBe(1);
    expect(fs.statSync(process.env.PARENTSQUARE_LOGIN_GUARD_FILE!).mode & 0o777).toBe(0o600);
    // same process and a fresh process (new client) both refuse without a request
    await expect(c.request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ cause: "login_backoff" });
    const c2 = await client();
    await expect(c2.request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ cause: "login_backoff" });
    expect(site.count("POST /sessions")).toBe(1);
  });

  test("changing the password clears the guard; success clears it too", async () => {
    process.env.PARENTSQUARE_PASSWORD = "wrong-password";
    await expect((await client()).request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ cause: "credential_rejected" });
    process.env.PARENTSQUARE_PASSWORD = "pw-secret";
    await (await client()).request("GET", "/schools/10001/feeds");
    expect(site.count("POST /sessions")).toBe(2);
    expect(fs.existsSync(process.env.PARENTSQUARE_LOGIN_GUARD_FILE!)).toBe(false);
  });

  test("expired guard allows another attempt; repeated failures back off longer", async () => {
    process.env.PARENTSQUARE_PASSWORD = "wrong-password";
    await expect((await client()).request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ cause: "credential_rejected" });
    const p = process.env.PARENTSQUARE_LOGIN_GUARD_FILE!;
    const g = JSON.parse(fs.readFileSync(p, "utf8"));
    g.blockedUntil = new Date(Date.now() - 1000).toISOString();
    fs.writeFileSync(p, JSON.stringify(g));
    await expect((await client()).request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ cause: "credential_rejected" });
    const g2 = JSON.parse(fs.readFileSync(p, "utf8"));
    expect(g2.failures).toBe(2);
    expect(Date.parse(g2.blockedUntil) - Date.parse(g2.lastFailureAt)).toBeGreaterThan(29 * 60_000);
  });

  test("server error on login is not judged as rejected credentials", async () => {
    site.on("POST /sessions", () => ({ status: 500, body: "oops" }));
    await expect((await client()).request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ status: 500 });
    expect(fs.existsSync(process.env.PARENTSQUARE_LOGIN_GUARD_FILE!)).toBe(false);
  });
});

describe("block, MFA, 429, timeout, network", () => {
  test("Cloudflare challenge is reported as blocked and keeps the cached session", async () => {
    const c = await client();
    await c.request("GET", "/schools/10001/feeds");
    site.on("GET /blocked", () => ({ status: 403, headers: { "content-type": "text/html", "cf-mitigated": "challenge" }, body: "<title>Just a moment...</title>" }));
    await expect(c.request("GET", "/blocked")).rejects.toMatchObject({ cause: "blocked" });
    expect(fs.existsSync(process.env.PARENTSQUARE_CACHE_FILE!)).toBe(true);
    expect(site.count("POST /sessions")).toBe(1);
  });

  test("detectBlock variants", async () => {
    const { detectBlock } = await import("../src/http.js");
    expect(detectBlock({ status: 403, body: "<html>challenge-platform</html>", contentType: "text/html" })).toMatch(/Cloudflare/);
    expect(detectBlock({ status: 503, body: "scheduled maintenance", contentType: "text/html" })).toMatch(/maintenance/);
    expect(detectBlock({ status: 503, body: "{}", contentType: "application/json" })).toMatch(/503/);
    expect(detectBlock({ status: 403, body: "Please verify you are human (captcha)", contentType: "text/html" })).toMatch(/CAPTCHA/);
    expect(detectBlock({ status: 403, body: "Access denied", contentType: "text/html" })).toMatch(/403/);
    expect(detectBlock({ status: 200, body: FEED_HTML, contentType: "text/html" })).toBeNull();
    expect(detectBlock({ status: 200, body: "" })).toBeNull();
  });

  test("maintenance page during a request -> blocked", async () => {
    const c = await client();
    await c.request("GET", "/schools/10001/feeds");
    site.on("GET /m", () => ({ status: 503, headers: { "content-type": "text/html" }, body: "We'll be right back - maintenance" }));
    await expect(c.request("GET", "/m")).rejects.toMatchObject({ cause: "blocked" });
  });

  test("MFA redirect after password -> verification_code_required, and submitLoginCode finishes login", async () => {
    site.on("POST /sessions", () => ({ status: 302, headers: { location: "/signin?mfa_required=true&contact_value=p%40example.com" } }));
    const c = await client();
    await expect(c.request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ cause: "verification_code_required" });
    expect(c.pendingMfa).not.toBeNull();
    // further calls do not start another login
    await expect(c.request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ cause: "verification_code_required" });
    expect(site.count("POST /sessions")).toBe(1);
    site.on("POST /mfa/submit", (req) => (JSON.parse(req.body).code === "123456" ? { status: 200, headers: { "content-type": "application/json", "set-cookie": "ps_r=r1" }, body: '{"user_id":1}' } : { status: 422, body: "{}" }));
    await expect(c.submitLoginCode("000000")).rejects.toMatchObject({ cause: "verification_code_required" });
    await expect(c.submitLoginCode("123456")).resolves.toEqual({ ok: true });
    expect(c.pendingMfa).toBeNull();
    await c.request("GET", "/schools/10001/feeds");
    await expect(c.submitLoginCode("123456")).rejects.toThrow(/No ParentSquare login is waiting/);
  });

  test("429 with Retry-After is retried, then succeeds", async () => {
    const c = await client();
    await c.request("GET", "/schools/10001/feeds");
    site.on("GET /rl", (_r, n) => (n === 1 ? { status: 429, headers: { "retry-after": "0" } } : { status: 200, headers: { "content-type": "application/json" }, body: "{}" }));
    const r = await c.request("GET", "/rl");
    expect(r.status).toBe(200);
    expect(site.count("GET /rl")).toBe(2);
  });

  test("429 persisting past retry limit -> rate_limited; long Retry-After is not waited on", async () => {
    const c = await client();
    await c.request("GET", "/schools/10001/feeds");
    site.on("GET /rl2", () => ({ status: 429, headers: { "retry-after": "0" } }));
    await expect(c.request("GET", "/rl2")).rejects.toMatchObject({ cause: "rate_limited" });
    expect(site.count("GET /rl2")).toBe(3);
    site.on("GET /rl3", () => ({ status: 429, headers: { "retry-after": new Date(Date.now() + 3600_000).toUTCString() } }));
    await expect(c.request("GET", "/rl3")).rejects.toMatchObject({ cause: "rate_limited" });
    expect(site.count("GET /rl3")).toBe(1);
  });

  test("request timeout -> timeout error", async () => {
    process.env.PARENTSQUARE_TIMEOUT_MS = "200";
    const c = await client();
    await c.request("GET", "/schools/10001/feeds");
    site.on("GET /slow", () => ({ status: 200, body: "late", delayMs: 1000 }));
    await expect(c.request("GET", "/slow")).rejects.toMatchObject({ cause: "timeout" });
  });

  test("network error (connection refused) -> network_error", async () => {
    const c = await client();
    await c.request("GET", "/schools/10001/feeds");
    await site.stop();
    await expect(c.request("GET", "/schools/10001/feeds")).rejects.toMatchObject({ cause: "network_error" });
    site = await new MockSite().start();
  });

  test("HTTP 4xx -> HttpError with step", async () => {
    const c = await client();
    await c.request("GET", "/schools/10001/feeds");
    await expect(c.request("GET", "/missing")).rejects.toMatchObject({ status: 404, cause: "http_error" });
  });
});

describe("JSON, CSRF and GraphQL", () => {
  test("getJson parses JSON and reports non-JSON as parse_error", async () => {
    const c = await client();
    site.on("GET /j", () => ({ status: 200, headers: { "content-type": "application/json" }, body: '{"a":1}' }));
    site.on("GET /nj", () => ({ status: 200, headers: { "content-type": "text/html" }, body: FEED_HTML }));
    expect(await c.getJson("/j")).toEqual({ a: 1 });
    await expect(c.getJson("/nj")).rejects.toMatchObject({ cause: "parse_error" });
    expect(await c.getHtml("/nj")).toBe(FEED_HTML);
  });

  test("GraphQL refreshes CSRF once on a CSRF error, then fails on persistent errors", async () => {
    const c = await client();
    site.on("POST /graphql", (req, n) => {
      if (n === 1) return { status: 200, headers: { "content-type": "application/json" }, body: '{"errors":[{"message":"Invalid authenticity token"}]}' };
      return { status: 200, headers: { "content-type": "application/json" }, body: '{"data":{"ok":true}}' };
    });
    expect(await c.graphql("Op", "query Op { x }", {})).toEqual({ ok: true });
    expect(site.count("GET /")).toBeGreaterThanOrEqual(1);
    site.on("POST /graphql", () => ({ status: 200, headers: { "content-type": "application/json" }, body: '{"errors":[{"message":"boom"}]}' }));
    await expect(c.graphql("Op", "query Op { x }", {})).rejects.toThrow(/boom/);
    site.on("POST /graphql", () => ({ status: 200, headers: { "content-type": "text/html" }, body: "<html/>" }));
    await expect(c.graphql("Op", "query Op { x }", {})).rejects.toMatchObject({ cause: "parse_error" });
  });
});

describe("redaction", () => {
  test("cookies, tokens and registered secrets are redacted", async () => {
    const { redact, registerSecret, describeError, AuthError } = await import("../src/errors.js");
    registerSecret("super-secret-pw");
    const s = redact("pw=super-secret-pw cookie ps_s=abc123; authenticity_token=xyz789 session[password]=hunter2 /x?token=tok123");
    expect(s).not.toContain("super-secret-pw");
    expect(s).not.toContain("abc123");
    expect(s).not.toContain("xyz789");
    expect(s).not.toContain("hunter2");
    expect(s).not.toContain("tok123");
    const e = new AuthError("bad ps_r=zzz", "credential_rejected", "login", "fix");
    expect(e.message).toBe("bad ps_r=[redacted]");
    expect(describeError(e)).toMatchObject({ cause: "credential_rejected", step: "login", fix: "fix" });
    expect(describeError(new Error("plain"))).toMatchObject({ cause: "unknown", message: "plain" });
    expect(describeError("str")).toMatchObject({ message: "str" });
  });
});
