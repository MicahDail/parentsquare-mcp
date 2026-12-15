/** Health and login-code tools. */
import { z } from "zod";
import type { ToolContext } from "./context.js";
import { healthcheck } from "../health.js";

export function register(ctx: ToolContext) {
  const { server, api, wrap, RO } = ctx;
  server.registerTool(
    "parentsquare_healthcheck",
    {
      title: "Health check",
      description:
        "Check whether the server can reach ParentSquare signed in. Reports which credential sources are set (never their values), the session source, and a named status: ok, credential_missing, credential_rejected, verification_code_required, blocked, rate_limited, network_error or session_expired, with a fix. Makes one request when the session is warm.",
      inputSchema: {},
      annotations: RO,
    },
    wrap(async () => healthcheck(api.client)),
  );
  server.registerTool(
    "parentsquare_submit_login_code",
    {
      title: "Submit login verification code",
      description:
        "Finish a login that ParentSquare paused for a verification code (MFA). Only works while a login started by this server process is waiting for a code; it never starts a login or asks ParentSquare to send a code.",
      inputSchema: { code: z.string().min(1).describe("The verification code ParentSquare sent") },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    wrap(async ({ code }) => {
      await api.client.submitLoginCode(code);
      return { ok: true, message: "Verification code accepted; the session is saved." };
    }),
  );
}
