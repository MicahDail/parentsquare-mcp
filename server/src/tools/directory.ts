/** directory tools. */
import { z } from "zod";
import type { ToolContext } from "./context.js";

export function register(ctx: ToolContext) {
  const { server, api, wrap, RO, schoolId, page } = ctx;
  server.registerTool(
    "parentsquare_get_directory",
    {
      title: "Get school directory",
      description: "School staff directory (JSON:API GET /api/v2/schools/:id/directory): staff names, roles, titles and departments.",
      inputSchema: { schoolId },
      annotations: RO,
    },
    wrap(async ({ schoolId }) => api.getDirectory(schoolId)),
  );
}
