/** attendance tools. */
import { z } from "zod";
import type { ToolContext } from "./context.js";

export function register(ctx: ToolContext) {
  const { server, api, wrap, RO, schoolId, page } = ctx;
  server.registerTool(
    "parentsquare_get_attendance",
    {
      title: "Get attendance / absence reports",
      description:
        "Parent-reported absences (GraphQL parentAbsenceReporting*): reportable students, reason options, and absence reports with dates, reason, message and attachments. Returns reports for all children on the account.",
      inputSchema: {
        schoolId,
        limit: z.number().int().min(1).max(200).optional().describe("Default 50"),
        cursor: z.string().optional().describe("nextCursor from a previous call"),
      },
      annotations: RO,
    },
    wrap(async (a) => api.getAttendance(a)),
  );
}
