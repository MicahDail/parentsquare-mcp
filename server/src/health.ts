/** parentsquare_healthcheck: lightweight credential/session diagnosis. */
import * as fs from "node:fs";
import { ParentSquareClient, cachePath, loginGuardPath } from "./http.js";
import { ParentSquareError, describeError } from "./errors.js";
import { VERSION } from "./version.js";

export async function healthcheck(client: ParentSquareClient) {
  const sources = client.credentialSources();
  const base = {
    version: VERSION,
    credentialSources: {
      PARENTSQUARE_EMAIL: sources.email ? "set" : "not set",
      PARENTSQUARE_PASSWORD: sources.password ? "set" : "not set",
      PARENTSQUARE_SESSION_COOKIE: sources.sessionCookie ? "set" : "not set",
    },
    sessionCacheFile: cachePath(),
    sessionCacheExists: fs.existsSync(cachePath()),
  };
  const guard = client.readGuard();
  const guardActive = !!guard && Date.parse(guard.blockedUntil) > Date.now();
  const before = client.requestCount;
  try {
    if (client.pendingMfa) {
      return { ...base, status: "verification_code_required", requests: 0, fix: "Call parentsquare_submit_login_code with the code ParentSquare sent." };
    }
    // One lightweight signed-in request: GET / redirects to the school feed when signed in.
    // One request, redirects not followed: GET / answers 302 to the school when signed in, or to /signin when not.
    const r = await client.request("GET", "/", { accept: "text/html,application/xhtml+xml", followRedirects: false });
    const signedIn =
      (r.status >= 300 && r.status < 400 && !!r.location && !/\/signin|\/sessions\/new/.test(r.location)) ||
      (r.status === 200 && /csrf-token/.test(r.body) && !/name="session\[password\]"/.test(r.body));
    return {
      ...base,
      status: signedIn ? "ok" : "session_expired",
      sessionSource: client.sessionSource,
      accountBound: sources.email && sources.password ? true : null,
      httpStatus: r.status,
      requests: client.requestCount - before,
    };
  } catch (e) {
    const d = describeError(e);
    let status: string = d.cause;
    if (d.cause === "login_backoff") status = "credential_rejected";
    if (d.cause === "timeout") status = "network_error";
    if (d.cause === "session_expired" && !sources.email && !sources.password && !sources.sessionCookie) status = "credential_missing";
    return {
      ...base,
      status,
      step: d.step,
      message: d.message,
      fix: d.fix ?? null,
      loginGuard: guard ? { failures: guard.failures, blockedUntil: guard.blockedUntil, active: guardActive, file: loginGuardPath() } : null,
      requests: client.requestCount - before,
    };
  }
}
