/** posts tools. */
import { briefPosts } from "./brief.js";
import { z } from "zod";
import type { ToolContext } from "./context.js";

export function register(ctx: ToolContext) {
  const { server, api, wrap, RO, schoolId, page, view } = ctx;
  server.registerTool(
    "parentsquare_list_posts",
    {
      title: "List posts",
      description:
        "List posts/announcements from the school feed (or a class section / group feed), newest first, 10 per page. Includes id, title, author, ISO publish time, audience, scope (school | district | class:<name> | group:<name>), text, attachments and event info. Returns posts for all children on the account (the school feed includes every child's class and group posts).",
      inputSchema: {
        view,
        schoolId,
        sectionId: z.number().int().optional().describe("Class section id to list that class's feed instead"),
        groupId: z.number().int().optional().describe("Group id to list that group's feed instead"),
        page,
        includeText: z.boolean().optional().describe("Include post body text (default true)"),
      },
      annotations: RO,
    },
    wrap(async ({ view, ...a }) => {
      const d = await api.listPosts(a);
      return view === "brief" ? briefPosts(d as any) : d;
    }),
  );

  server.registerTool(
    "parentsquare_get_post",
    {
      title: "Get post",
      description:
        "Get one post/feed item by id (/feeds/:id): full body text, author, date, audience, attachments (download URLs), event date, comments, and sign-up lists if present.",
      inputSchema: { feedId: z.number().int().describe("Feed/post id, e.g. 70000004") },
      annotations: RO,
    },
    wrap(async ({ feedId }) => api.getPost(feedId)),
  );

  server.registerTool(
    "parentsquare_list_notices",
    {
      title: "List alerts and notices",
      description:
        "Alerts & Notices page (/schools/:id/notices?html=true), scraped from HTML. The page markup was not captured during mapping, so parsing is best-effort; if nothing is parsed the page text excerpt is returned in `note`.",
      inputSchema: { schoolId },
      annotations: RO,
    },
    wrap(async ({ schoolId }) => api.listNotices(schoolId)),
  );
}
