import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

export interface Recorded {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export type Handler = (req: Recorded, n: number) => MockResponse | Promise<MockResponse>;
export interface MockResponse {
  status?: number;
  headers?: Record<string, string | string[]>;
  body?: string;
  delayMs?: number;
}

/** Tiny local HTTP server standing in for parentsquare.com. */
export class MockSite {
  server: http.Server;
  requests: Recorded[] = [];
  routes = new Map<string, Handler>();
  url = "";
  async start() {
    this.server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", async () => {
        const rec = { method: req.method || "GET", path: req.url || "/", headers: req.headers, body };
        this.requests.push(rec);
        const key = rec.method + " " + rec.path.split("?")[0];
        const h = this.routes.get(key) ?? this.routes.get(rec.path.split("?")[0]);
        const n = this.requests.filter((r) => r.method === rec.method && r.path.split("?")[0] === rec.path.split("?")[0]).length;
        const out: MockResponse = h ? await h(rec, n) : { status: 404, body: "not found" };
        if (out.delayMs) await new Promise((r) => setTimeout(r, out.delayMs));
        res.writeHead(out.status ?? 200, out.headers ?? {});
        res.end(out.body ?? "");
      });
    });
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", () => r()));
    this.url = "http://127.0.0.1:" + (this.server.address() as AddressInfo).port;
    return this;
  }
  on(route: string, h: Handler) {
    this.routes.set(route, h);
    return this;
  }
  count(route: string) {
    return this.requests.filter((r) => r.method + " " + r.path.split("?")[0] === route || r.path.split("?")[0] === route).length;
  }
  async stop() {
    await new Promise<void>((r) => this.server.close(() => r()));
  }
}

export const SIGNIN_HTML = '<html><head><meta name="csrf-token" content="signin-csrf-token-123"></head><body><form action="/sessions"><input name="authenticity_token" value="signin-auth-token-456"><input name="session[email]"><input name="session[password]"></form></body></html>';
export const FEED_HTML = '<html><head><meta name="csrf-token" content="feed-csrf-token-789"></head><body>feed</body></html>';

/** Routes for a normal password login and a signed-in feed. */
export function standardRoutes(site: MockSite, opts: { password?: string } = {}) {
  const pw = opts.password ?? "pw-secret";
  site.on("GET /signin", () => ({ status: 200, headers: { "content-type": "text/html", "set-cookie": "ps_s=anon; Path=/" }, body: SIGNIN_HTML }));
  site.on("POST /sessions", (req) => {
    const p = new URLSearchParams(req.body);
    if (p.get("session[password]") === pw && p.get("session[email]")) {
      return { status: 302, headers: { location: "/schools/10001/feeds", "set-cookie": ["ps_r=r1; Path=/", "ps_a=a1; Path=/"] } };
    }
    return { status: 200, headers: { "content-type": "text/html" }, body: SIGNIN_HTML + "<div>Invalid email or password</div>" };
  });
  site.on("GET /schools/10001/feeds", (req) =>
    String(req.headers.cookie || "").includes("ps_r=")
      ? { status: 200, headers: { "content-type": "text/html" }, body: FEED_HTML }
      : { status: 302, headers: { location: "/signin" } },
  );
  site.on("GET /", (req) =>
    String(req.headers.cookie || "").includes("ps_r=")
      ? { status: 302, headers: { location: "/schools/10001/feeds" } }
      : { status: 302, headers: { location: "/signin" } },
  );
  return site;
}

export function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "psq-test-"));
}
