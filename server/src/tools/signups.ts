/** signups tools. */
import { z } from "zod";
import type { ToolContext } from "./context.js";

export function register(ctx: ToolContext) {
  const { server, api, wrap, RO, schoolId, page } = ctx;
  server.registerTool(
    "parentsquare_list_signups",
    {
      title: "List sign-ups and RSVPs",
      description:
        "Open sign-ups & RSVPs (/schools/:id/sign_ups) with audience, scope, dates and structured `counts` (items, itemsFilled, filledUnits, requestedUnits...). Returns sign-ups for all children on the account.",
      inputSchema: { schoolId },
      annotations: RO,
    },
    wrap(async ({ schoolId }) => api.listSignups(schoolId)),
  );

  server.registerTool(
    "parentsquare_get_signup",
    {
      title: "Get sign-up details",
      description: "Sign-up / wish-list detail (/feeds/:id): each item with quantity, filled/open counts, status, and who signed up.",
      inputSchema: { feedId: z.number().int() },
      annotations: RO,
    },
    wrap(async ({ feedId }) => api.getSignup(feedId)),
  );
}
