/**
 * HTTP layer: cookie jar, session cache bound to the account, CSRF handling, serialized + throttled requests,
 * timeouts, 429 handling, block/challenge detection, login backoff, MFA detection,
 * and automatic re-login when the session expires.
 *
 * Credentials are only ever read from environment variables; nothing is hardcoded.
 */
import { fetch, type Response as UResponse } from "undici";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as crypto from "node:crypto";
import * as cheerio from "cheerio";
import {
  AuthError,
  BlockedError,
  HttpError,
  NetworkError,
  ParentSquareError,
  ParseError,
  RateLimitedError,
  TimeoutError,
  redact,
  registerSecret,
} from "./errors.js";

export { AuthError, HttpError, BlockedError, RateLimitedError, TimeoutError, NetworkError, ParseError, ParentSquareError };

export const BASE_URL = (process.env.PARENTSQUARE_BASE_URL || "https://www.parentsquare.com").replace(/\/$/, "");
const USER_AGENT =
  process.env.PARENTSQUARE_USER_AGENT ||
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36";

const num = (name: string, dflt: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== undefined && process.env[name] !== "" ? v : dflt;
};
const minDelayMs = () => num("PARENTSQUARE_MIN_DELAY_MS", 350);
const timeoutMs = () => num("PARENTSQUARE_TIMEOUT_MS", 30_000);
const backoffMs = () => num("PARENTSQUARE_LOGIN_BACKOFF_MIN", 15) * 60_000;
const maxRetries429 = () => num("PARENTSQUARE_MAX_429_RETRIES", 2);
const maxRetryAfterMs = () => num("PARENTSQUARE_MAX_RETRY_AFTER_MS", 60_000);

/** Minimal cookie jar (name -> value) for a single host. */
export class CookieJar {
  private cookies = new Map<string, string>();
  absorb(res: UResponse) {
    const setCookies: string[] =
      typeof (res.headers as any).getSetCookie === "function" ? (res.headers as any).getSetCookie() : [];
    for (const sc of setCookies) {
      const [pair, ...attrs] = sc.split(";");
      const eq = pair.indexOf("=");
      if (eq < 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => /^\s*(max-age=0|expires=Thu, 01 Jan 1970)/i.test(a)) || value === "";
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  setFromHeader(cookieHeader: string) {
    for (const part of cookieHeader.split(";")) {
      const eq = part.indexOf("=");
      if (eq < 0) continue;
      this.cookies.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    }
  }
  header(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  names(): string[] {
    return [...this.cookies.keys()];
  }
  clear() {
    this.cookies.clear();
  }
  get size() {
    return this.cookies.size;
  }
  toJSON() {
    return Object.fromEntries(this.cookies);
  }
  loadJSON(obj: Record<string, string>) {
    for (const [k, v] of Object.entries(obj)) this.cookies.set(k, v);
  }
}

function cacheDir(): string {
  const dir = process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  return path.join(dir, "parentsquare-mcp");
}

export function cachePath(): string {
  if (process.env.PARENTSQUARE_CACHE_FILE) return process.env.PARENTSQUARE_CACHE_FILE;
  return path.join(cacheDir(), "session.json");
}

/** Persisted failed-login guard, next to the session cache. */
export function loginGuardPath(): string {
  if (process.env.PARENTSQUARE_LOGIN_GUARD_FILE) return process.env.PARENTSQUARE_LOGIN_GUARD_FILE;
  return path.join(path.dirname(cachePath()), "login-guard.json");
}

interface LoginGuard {
  account: string;
  failures: number;
  lastFailureAt: string;
  blockedUntil: string;
}

interface SessionCache {
  savedAt: string;
  cookies: Record<string, string>;
  /** salted digest of the credentials that created this session (absent for caches written before 0.5.0) */
  account?: string;
  salt?: string;
}

function writePrivate(p: string, data: unknown) {
  fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, p);
  fs.chmodSync(p, 0o600);
}

function readJson<T>(p: string): T | null {
  try {
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, "utf8")) as T;
  } catch {
    return null;
  }
}

function digest(salt: string, email: string, password: string): string {
  return crypto.createHash("sha256").update(salt).update("\0").update(email.trim().toLowerCase()).update("\0").update(password).digest("hex");
}

/** Stable per-account key (email only) used to scope the login guard. */
function accountKey(email: string, password = ""): string {
  return crypto.createHash("sha256").update("guard\0").update(email.trim().toLowerCase()).update("\0").update(password).digest("hex").slice(0, 16);
}

export interface FetchResult {
  status: number;
  url: string;
  contentType: string;
  body: string;
  location: string | null;
  headers: Record<string, string>;
}

function browserHeaders(accept: string): Record<string, string> {
  return {
    "user-agent": USER_AGENT,
    accept,
    "accept-language": "en-US,en;q=0.9",
    "sec-fetch-dest": accept.startsWith("text/html") ? "document" : "empty",
    "sec-fetch-mode": accept.startsWith("text/html") ? "navigate" : "cors",
    "sec-fetch-site": "same-origin",
    "upgrade-insecure-requests": "1",
  };
}

/** Detect bot-protection / challenge / maintenance pages. Returns a short reason or null. */
export function detectBlock(r: { status: number; body: string; headers?: Record<string, string>; contentType?: string }): string | null {
  const h = r.headers || {};
  const body = r.body || "";
  const html = !r.contentType || r.contentType.includes("text/html");
  if (h["cf-mitigated"] === "challenge") return "Cloudflare challenge (cf-mitigated: challenge)";
  if (html && /<title>\s*(Just a moment|Attention Required! \| Cloudflare)/i.test(body)) return "Cloudflare challenge page";
  if (html && /challenge-platform|cf-browser-verification|cf_chl_opt|__cf_chl/i.test(body) && r.status !== 200) return "Cloudflare challenge page";
  if (html && /(verify you are (a )?human|are you a robot|captcha)/i.test(body) && (r.status === 403 || r.status === 429 || r.status === 503))
    return "CAPTCHA / human-verification page";
  if (r.status === 403 && html && /access denied|request blocked|forbidden/i.test(body) && !/session\[password\]/.test(body)) return "HTTP 403 access denied page";
  if ((r.status === 503 || r.status === 502) && html && /maintenance|be right back|temporarily unavailable|scheduled maintenance/i.test(body))
    return "maintenance page";
  if (r.status === 503 && !html) return "HTTP 503 service unavailable";
  return null;
}

/** Detect the MFA / verification-code step. */
export function detectMfa(r: { status: number; body: string; location: string | null }): boolean {
  const loc = r.location || "";
  if (/[?&]mfa_required=true/i.test(loc) || /\/mfa(\/|$|\?)/i.test(loc)) return true;
  if (r.status === 200 && /mfa_required=true/i.test(r.body) && /code-verification/i.test(r.body)) return true;
  return false;
}

function parseRetryAfter(v: string | undefined): number | null {
  if (!v) return null;
  const secs = Number(v);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const t = Date.parse(v);
  if (Number.isFinite(t)) return Math.max(0, t - Date.now());
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type SessionSource = "env_cookie" | "cache" | "login" | "none";

export class ParentSquareClient {
  jar = new CookieJar();
  private csrf: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;
  private loggedIn = false;
  private usedEnvCookie = false;
  private sessionPromise: Promise<void> | null = null;
  private loginPromise: Promise<void> | null = null;
  sessionSource: SessionSource = "none";
  /** Set when a login stopped at the MFA step; holds the data needed to submit the code. */
  pendingMfa: { since: string } | null = null;
  requestCount = 0;

  // ---------- serialization / throttling ----------
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const wait = this.lastRequestAt + minDelayMs() - Date.now();
      if (wait > 0) await sleep(wait);
      try {
        return await fn();
      } finally {
        this.lastRequestAt = Date.now();
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** One fetch with timeout; maps network failures to typed errors. */
  private async fetchOnce(method: "GET" | "POST", abs: string, headers: Record<string, string>, body?: string) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs());
    const step = `${method} ${new URL(abs).pathname}`;
    try {
      this.requestCount++;
      return await fetch(abs, { method, headers, body, redirect: "manual", signal: ac.signal });
    } catch (e: any) {
      if (ac.signal.aborted || e?.name === "AbortError" || e?.cause?.name === "AbortError")
        throw new TimeoutError(`Request timed out after ${timeoutMs()} ms`, step);
      throw new NetworkError(`Network error: ${redact(String(e?.cause?.code || e?.code || e?.message || e))}`, step);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Raw request that does NOT follow redirects; updates cookie jar; retries 429 within limits. */
  private async raw(
    method: "GET" | "POST",
    url: string,
    opts: { accept?: string; headers?: Record<string, string>; body?: string } = {},
  ): Promise<FetchResult> {
    const abs = url.startsWith("http") ? url : BASE_URL + url;
    const headers: Record<string, string> = {
      ...browserHeaders(opts.accept || "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"),
      ...(opts.headers || {}),
    };
    const cookie = this.jar.header();
    if (cookie) headers["cookie"] = cookie;
    const step = `${method} ${new URL(abs).pathname}`;
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetchOnce(method, abs, headers, opts.body);
      this.jar.absorb(res);
      for (const c of Object.values(this.jar.toJSON())) registerSecret(c);
      const body = await res.text();
      const hdrs: Record<string, string> = {};
      res.headers.forEach((v, k) => (hdrs[k.toLowerCase()] = v));
      const r: FetchResult = {
        status: res.status,
        url: abs,
        contentType: res.headers.get("content-type") || "",
        body,
        location: res.headers.get("location"),
        headers: hdrs,
      };
      if (r.status === 429) {
        const ra = parseRetryAfter(hdrs["retry-after"]);
        if (attempt < maxRetries429() && (ra === null || ra <= maxRetryAfterMs())) {
          await sleep(ra ?? Math.min(maxRetryAfterMs(), 2000 * 2 ** attempt));
          continue;
        }
        throw new RateLimitedError(`HTTP 429 Too Many Requests for ${step}${ra !== null ? ` (Retry-After ${Math.round(ra / 1000)} s)` : ""}`, ra, step);
      }
      const block = detectBlock(r);
      if (block) throw new BlockedError(`ParentSquare returned a ${block} for ${step} (HTTP ${r.status})`, step);
      return r;
    }
  }

  // ---------- session persistence ----------
  private creds() {
    const email = process.env.PARENTSQUARE_EMAIL || "";
    const password = process.env.PARENTSQUARE_PASSWORD || "";
    registerSecret(password);
    return { email, password };
  }

  private loadCache(): boolean {
    const data = readJson<SessionCache>(cachePath());
    if (!data || !data.cookies || typeof data.cookies !== "object") return false;
    const { email, password } = this.creds();
    if (email && password) {
      // Bind the cache to the account: drop it if the credentials changed.
      if (!data.account || !data.salt || digest(data.salt, email, password) !== data.account) {
        this.clearCache();
        return false;
      }
    }
    this.jar.loadJSON(data.cookies);
    return this.jar.size > 0;
  }

  saveCache() {
    try {
      const { email, password } = this.creds();
      const prev = readJson<SessionCache>(cachePath());
      const salt = prev?.salt || crypto.randomBytes(16).toString("hex");
      const data: SessionCache = { savedAt: new Date().toISOString(), cookies: this.jar.toJSON() };
      if (email && password && !this.usedEnvCookie) {
        data.salt = salt;
        data.account = digest(salt, email, password);
      } else if (prev?.account && prev?.salt) {
        data.salt = prev.salt;
        data.account = prev.account;
      }
      writePrivate(cachePath(), data);
    } catch {
      /* cache is best-effort */
    }
  }

  clearCache() {
    try {
      fs.rmSync(cachePath(), { force: true });
    } catch {
      /* ignore */
    }
  }

  // ---------- login guard (persisted backoff after rejected credentials) ----------
  readGuard(): LoginGuard | null {
    const g = readJson<LoginGuard>(loginGuardPath());
    if (!g) return null;
    const { email, password } = this.creds();
    if (email && g.account !== accountKey(email, password)) return null; // credentials changed: guard no longer applies
    return g;
  }

  private guardActive(): LoginGuard | null {
    const g = this.readGuard();
    if (g && Date.parse(g.blockedUntil) > Date.now()) return g;
    return null;
  }

  private recordLoginFailure() {
    const { email, password } = this.creds();
    const prev = this.readGuard();
    const failures = (prev?.failures || 0) + 1;
    const wait = backoffMs() * 2 ** Math.min(failures - 1, 4);
    writePrivate(loginGuardPath(), {
      account: accountKey(email, password),
      failures,
      lastFailureAt: new Date().toISOString(),
      blockedUntil: new Date(Date.now() + wait).toISOString(),
    } satisfies LoginGuard);
  }

  clearGuard() {
    try {
      fs.rmSync(loginGuardPath(), { force: true });
    } catch {
      /* ignore */
    }
  }

  private hasPasswordCreds(): boolean {
    return !!(process.env.PARENTSQUARE_EMAIL && process.env.PARENTSQUARE_PASSWORD);
  }

  credentialSources() {
    return {
      email: !!process.env.PARENTSQUARE_EMAIL,
      password: !!process.env.PARENTSQUARE_PASSWORD,
      sessionCookie: !!process.env.PARENTSQUARE_SESSION_COOKIE?.trim(),
    };
  }

  /** Establish a session: env cookie > cache > password login. Concurrent callers share one attempt. */
  async ensureSession(force = false): Promise<void> {
    if (this.loggedIn && !force) return;
    if (this.sessionPromise) return this.sessionPromise;
    this.sessionPromise = this.establish(force).finally(() => {
      this.sessionPromise = null;
    });
    return this.sessionPromise;
  }

  private async establish(force: boolean): Promise<void> {
    if (this.loggedIn && !force) return;
    if (!force) {
      const envCookie = process.env.PARENTSQUARE_SESSION_COOKIE;
      if (envCookie && envCookie.trim()) {
        registerSecret(envCookie.trim());
        this.jar.clear();
        this.jar.setFromHeader(envCookie.trim());
        this.usedEnvCookie = true;
        this.loggedIn = true;
        this.sessionSource = "env_cookie";
        return;
      }
      if (this.loadCache()) {
        this.loggedIn = true;
        this.sessionSource = "cache";
        return;
      }
    }
    if (this.hasPasswordCreds()) {
      await this.loginShared();
      return;
    }
    if (force && this.usedEnvCookie) {
      throw new AuthError(
        "The ParentSquare session cookie (PARENTSQUARE_SESSION_COOKIE) is no longer valid and no PARENTSQUARE_EMAIL/PARENTSQUARE_PASSWORD are configured to log in again.",
        "session_expired",
        "session check",
        "Copy a fresh Cookie header from a signed-in browser into PARENTSQUARE_SESSION_COOKIE, or configure PARENTSQUARE_EMAIL and PARENTSQUARE_PASSWORD.",
      );
    }
    throw new AuthError(
      "No ParentSquare credentials. Set PARENTSQUARE_EMAIL + PARENTSQUARE_PASSWORD, or PARENTSQUARE_SESSION_COOKIE.",
      "credential_missing",
      "credentials",
      "Set PARENTSQUARE_EMAIL and PARENTSQUARE_PASSWORD (env or .env), or PARENTSQUARE_SESSION_COOKIE.",
    );
  }

  private loginShared(): Promise<void> {
    if (!this.loginPromise) {
      this.loginPromise = this.login().finally(() => {
        this.loginPromise = null;
      });
    }
    return this.loginPromise;
  }

  /**
   * Password login (Rails form), verified live:
   *   GET  /signin   -> sets ps_s cookie, form with authenticity_token
   *   POST /sessions -> utf8, authenticity_token, session[email], session[password], commit=Sign In
   * Verified live 2026-12-13 (no MFA).
   */
  async login(): Promise<void> {
    if (this.pendingMfa) {
      throw new AuthError(
        "ParentSquare is waiting for a verification code for the login already started. Submit it with parentsquare_submit_login_code.",
        "verification_code_required",
        "login (MFA)",
        "Call parentsquare_submit_login_code with the code ParentSquare sent.",
      );
    }
    const guard = this.guardActive();
    if (guard) {
      const mins = Math.ceil((Date.parse(guard.blockedUntil) - Date.now()) / 60_000);
      throw new AuthError(
        `ParentSquare login is paused after ${guard.failures} failed attempt(s) (last at ${guard.lastFailureAt}) to avoid repeated rejected logins. Retrying in about ${mins} min.`,
        "login_backoff",
        "login",
        "Check PARENTSQUARE_EMAIL/PARENTSQUARE_PASSWORD. Signing in successfully clears the pause; or delete the login guard file.",
      );
    }
    this.jar.clear();
    this.csrf = null;
    const page = await this.enqueue(() => this.raw("GET", "/signin"));
    if (page.status !== 200) throw new AuthError(`Could not load /signin (HTTP ${page.status})`, "session_expired", "login: GET /signin");
    const $ = cheerio.load(page.body);
    const form = $('form[action="/sessions"]').first();
    const token = form.find('input[name="authenticity_token"]').attr("value") || $('meta[name="csrf-token"]').attr("content");
    if (!token) throw new ParseError("Could not find authenticity_token on /signin", "login: GET /signin");
    registerSecret(token);
    const { email, password } = this.creds();
    const body = new URLSearchParams({
      utf8: "\u2713",
      authenticity_token: token,
      "session[email]": email,
      "session[password]": password,
      commit: "Sign In",
    }).toString();
    const res = await this.enqueue(() =>
      this.raw("POST", "/sessions", {
        body,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: BASE_URL,
          referer: BASE_URL + "/signin",
        },
      }),
    );
    const loc = res.location || "";
    if (detectMfa(res)) {
      this.captureCsrf(res.body);
      this.pendingMfa = { since: new Date().toISOString() };
      throw new AuthError(
        "ParentSquare asked for a verification code (MFA) after the password. The login is paused until the code is submitted.",
        "verification_code_required",
        "login (MFA)",
        "Call parentsquare_submit_login_code with the code ParentSquare sent by email or text.",
      );
    }
    if (res.status >= 300 && res.status < 400 && !/\/signin/.test(loc)) {
      this.loggedIn = true;
      this.usedEnvCookie = false;
      this.sessionSource = "login";
      this.clearGuard();
      this.saveCache();
      return;
    }
    if (res.status === 200 && !/session\[(email|password)\]/.test(res.body) && !/invalid/i.test(res.body)) {
      this.loggedIn = true;
      this.sessionSource = "login";
      this.clearGuard();
      this.saveCache();
      return;
    }
    if (res.status >= 500) {
      throw new HttpError(`ParentSquare login failed with HTTP ${res.status} (server error, credentials not judged)`, res.status, "/sessions", "login: POST /sessions");
    }
    this.recordLoginFailure();
    throw new AuthError(
      `ParentSquare rejected the login (HTTP ${res.status}${loc ? ", redirect " + loc : ""}). Further login attempts are paused for ${Math.round(backoffMs() / 60_000)} min.`,
      "credential_rejected",
      "login: POST /sessions",
      "Check PARENTSQUARE_EMAIL and PARENTSQUARE_PASSWORD.",
    );
  }

  /** Submit the MFA verification code for a login that stopped at the code step. */
  async submitLoginCode(code: string): Promise<{ ok: true }> {
    if (!this.pendingMfa) {
      throw new AuthError(
        "No ParentSquare login is waiting for a verification code.",
        "verification_code_required",
        "MFA submit",
        "Call parentsquare_healthcheck or any tool first; if ParentSquare asks for a code, submit it here.",
      );
    }
    const { email } = this.creds();
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json",
      origin: BASE_URL,
      referer: BASE_URL + "/signin",
      "x-requested-with": "XMLHttpRequest",
    };
    if (this.csrf) headers["x-csrf-token"] = this.csrf;
    const payload = JSON.stringify({ data_value: email, email, code: String(code).trim() });
    const r = await this.enqueue(() => this.raw("POST", "/mfa/submit", { body: payload, headers, accept: "application/json" }));
    if (r.status >= 200 && r.status < 300) {
      this.pendingMfa = null;
      this.loggedIn = true;
      this.usedEnvCookie = false;
      this.sessionSource = "login";
      this.clearGuard();
      this.saveCache();
      return { ok: true };
    }
    throw new AuthError(
      `ParentSquare did not accept the verification code (HTTP ${r.status}).`,
      "verification_code_required",
      "MFA submit",
      "Check the code and try again, or sign in once in a browser and use PARENTSQUARE_SESSION_COOKIE.",
    );
  }

  private looksSignedOut(r: FetchResult): boolean {
    if (r.status === 401) return true;
    if (r.status >= 300 && r.status < 400 && r.location && /\/signin|\/sessions\/new/.test(r.location)) return true;
    if (r.status === 200 && r.contentType.includes("text/html") && /<form[^>]+action="\/sessions"/.test(r.body) && /name="session\[password\]"/.test(r.body))
      return true;
    return false;
  }

  /** Authenticated request with one automatic re-login on session expiry. Follows same-site redirects. */
  async request(
    method: "GET" | "POST",
    url: string,
    opts: { accept?: string; headers?: Record<string, string>; body?: string; followRedirects?: boolean } = {},
  ): Promise<FetchResult> {
    await this.ensureSession();
    const step = `${method} ${url.split("?")[0]}`;
    let retried = false;
    for (;;) {
      let r = await this.enqueue(() => this.raw(method, url, opts));
      // follow up to 5 redirects manually so we keep the cookie jar in sync
      let hops = 0;
      while (opts.followRedirects !== false && r.status >= 300 && r.status < 400 && r.location && hops < 5 && !/\/signin/.test(r.location)) {
        if (/[?&]mfa_required=true/i.test(r.location)) break;
        const next = new URL(r.location, r.url).toString();
        r = await this.enqueue(() => this.raw("GET", next, { accept: opts.accept }));
        hops++;
      }
      if (detectMfa(r)) {
        this.pendingMfa ??= { since: new Date().toISOString() };
        throw new AuthError("ParentSquare requires a verification code (MFA).", "verification_code_required", step, "Call parentsquare_submit_login_code with the code.");
      }
      if (this.looksSignedOut(r)) {
        if (retried) throw new AuthError("ParentSquare session is not valid (redirected to sign-in) even after logging in again.", "session_expired", step);
        retried = true;
        this.loggedIn = false;
        this.csrf = null;
        if (this.hasPasswordCreds()) {
          if (!this.usedEnvCookie) this.clearCache();
          this.usedEnvCookie = false;
          this.jar.clear();
          await this.ensureSession(true);
          continue;
        }
        this.clearCache();
        throw new AuthError(
          "ParentSquare session expired or invalid. Provide a fresh PARENTSQUARE_SESSION_COOKIE or configure PARENTSQUARE_EMAIL/PARENTSQUARE_PASSWORD.",
          "session_expired",
          step,
        );
      }
      if (r.status >= 400) throw new HttpError(`HTTP ${r.status} for ${step}`, r.status, url, step);
      if (r.contentType.includes("text/html")) this.captureCsrf(r.body);
      // persist rotated cookies
      if (!this.usedEnvCookie || this.jar.size) this.saveCache();
      return r;
    }
  }

  private captureCsrf(html: string) {
    const m = html.match(/<meta name="csrf-token" content="([^"]+)"/);
    if (m) {
      this.csrf = m[1];
      registerSecret(m[1]);
    }
  }

  async getHtml(pathname: string): Promise<string> {
    const r = await this.request("GET", pathname, {
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    });
    return r.body;
  }

  async getJson<T = any>(pathname: string, accept = "application/json, text/javascript, */*; q=0.01"): Promise<T> {
    const r = await this.request("GET", pathname, {
      accept,
      headers: { "x-requested-with": "XMLHttpRequest", referer: BASE_URL + "/" },
    });
    try {
      return JSON.parse(r.body) as T;
    } catch {
      throw new ParseError(`Expected JSON from ${pathname} but got ${r.contentType || "unknown content type"}`, `GET ${pathname}`);
    }
  }

  /** HTML of the most recent GET / response (root redirects to the school feed), so the nav can reuse it. */
  lastRootHtml: string | null = null;
  lastRootAt = 0;

  async csrfToken(): Promise<string> {
    if (this.csrf) return this.csrf;
    // Any signed-in HTML page carries <meta name="csrf-token">.
    this.lastRootHtml = await this.getHtml("/");
    this.lastRootAt = Date.now();
    if (!this.csrf) throw new ParseError("Could not obtain CSRF token from ParentSquare pages", "CSRF token");
    return this.csrf;
  }

  /** POST a GraphQL query (read-only queries only). */
  async graphql<T = any>(operationName: string, query: string, variables: Record<string, unknown>): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.csrfToken();
      const r = await this.request("POST", "/graphql", {
        accept: "*/*",
        body: JSON.stringify({ operationName, query, variables }),
        headers: {
          "content-type": "application/json",
          "x-csrf-token": token,
          origin: BASE_URL,
          referer: BASE_URL + "/",
        },
      });
      let json: any;
      try {
        json = JSON.parse(r.body);
      } catch {
        throw new ParseError(`GraphQL ${operationName}: non-JSON response (${r.contentType || "unknown"})`, `GraphQL ${operationName}`);
      }
      if (json.errors?.length) {
        const msg = json.errors.map((e: any) => e.message).join("; ");
        if (attempt === 0 && /csrf|authenticity/i.test(msg)) {
          this.csrf = null;
          continue;
        }
        throw new HttpError(`GraphQL ${operationName} error: ${msg}`, r.status, "/graphql", `GraphQL ${operationName}`);
      }
      return json.data as T;
    }
    throw new HttpError(`GraphQL ${operationName} failed after refreshing the CSRF token`, 0, "/graphql", `GraphQL ${operationName}`);
  }
}
