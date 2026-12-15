/** media tools. */
import { z } from "zod";
import type { ToolContext } from "./context.js";

export function register(ctx: ToolContext) {
  const { server, api, wrap, RO, schoolId, page } = ctx;
  server.registerTool(
    "parentsquare_list_photos",
    {
      title: "List photos",
      description: "Photos page (/schools/:id/feeds/photos): posts that have photos, with audience, scope, attachment names, thumbnail and full-size media URLs and download links. Returns photos for all children on the account.",
      inputSchema: {
        schoolId,
        sectionId: z.number().int().optional(),
        groupId: z.number().int().optional(),
        page,
      },
      annotations: RO,
    },
    wrap(async (a) => api.listMedia("photos", a)),
  );

  server.registerTool(
    "parentsquare_list_files",
    {
      title: "List files",
      description: "Files page (/schools/:id/feeds/files): posts that have file attachments, with audience, scope, file names and download links. Returns files for all children on the account.",
      inputSchema: {
        schoolId,
        sectionId: z.number().int().optional(),
        groupId: z.number().int().optional(),
        page,
      },
      annotations: RO,
    },
    wrap(async (a) => api.listMedia("files", a)),
  );
}
