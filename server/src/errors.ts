/**
 * Typed errors. Every error the server surfaces names the step that failed and a stable `cause` code,
 * and messages are redacted so cookies, CSRF/authenticity tokens and passwords never appear.
 */

export type ErrorCause =
  | "credential_missing"
  | "credential_rejected"
  | "login_backoff"
  | "verification_code_required"
  | "blocked"
  | "rate_limited"
  | "timeout"
  | "network_error"
  | "session_expired"
  | "http_error"
  | "parse_error"
  | "unknown";

export class ParentSquareError extends Error {
  constructor(
    message: string,
    public readonly cause: ErrorCause,
    public readonly step: string,
    public readonly fix?: string,
  ) {
    super(redact(message));
    this.name = new.target.name;
  }
  toJSON() {
    return { error: this.name, cause: this.cause, step: this.step, message: this.message, ...(this.fix ? { fix: this.fix } : {}) };
  }
}

export class AuthError extends ParentSquareError {
  constructor(message: string, cause: ErrorCause = "session_expired", step = "authentication", fix?: string) {
    super(message, cause, step, fix);
  }
}
export class BlockedError extends ParentSquareError {
  constructor(message: string, step = "request") {
    super(message, "blocked", step, "ParentSquare (or a bot-protection layer in front of it) refused the request. Wait and retry later; do not retry in a loop. The saved session was kept.");
  }
}
export class RateLimitedError extends ParentSquareError {
  constructor(message: string, public readonly retryAfterMs: number | null, step = "request") {
    super(message, "rate_limited", step, "ParentSquare asked to slow down (HTTP 429). Retry after the indicated delay.");
  }
}
export class TimeoutError extends ParentSquareError {
  constructor(message: string, step = "request") {
    super(message, "timeout", step, "The request timed out. Check the network and retry.");
  }
}
export class NetworkError extends ParentSquareError {
  constructor(message: string, step = "request") {
    super(message, "network_error", step, "Could not reach ParentSquare. Check the network connection.");
  }
}
export class HttpError extends ParentSquareError {
  constructor(message: string, public readonly status: number, public readonly url: string, step = "request") {
    super(message, "http_error", step);
  }
}
export class ParseError extends ParentSquareError {
  constructor(message: string, step = "parse response") {
    super(message, "parse_error", step, "ParentSquare's page or response format may have changed (unofficial private API).");
  }
}

/** Secrets registered at runtime (the configured password, cookie values) plus generic token patterns. */
const secrets = new Set<string>();
export function registerSecret(value: string | undefined | null) {
  if (value && value.length >= 4) secrets.add(value);
}

export function redact(input: string): string {
  let s = String(input ?? "");
  for (const v of secrets) if (v) s = s.split(v).join("[redacted]");
  s = s.replace(/\b(ps_[a-z]|_parentsquare_session|request_method)=([^;\s"']+)/gi, "$1=[redacted]");
  s = s.replace(/(authenticity_token|csrf[-_]token)(["']?\s*[:=]\s*["']?)([^"'&\s<]+)/gi, "$1$2[redacted]");
  s = s.replace(/(session\[password\]=)[^&\s]+/gi, "$1[redacted]");
  s = s.replace(/([?&](?:token|auth_token|access_token)=)[^&\s"']+/gi, "$1[redacted]");
  return s;
}

export function describeError(e: unknown): { error: string; cause: ErrorCause; step: string; message: string; fix?: string } {
  if (e instanceof ParentSquareError) return e.toJSON() as any;
  const msg = redact((e as any)?.message || String(e));
  return { error: (e as any)?.name || "Error", cause: "unknown", step: "tool call", message: msg };
}
