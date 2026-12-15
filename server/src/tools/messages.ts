/** messages tools. */
import { briefThreads } from "./brief.js";
import { z } from "zod";
import type { ToolContext } from "./context.js";

export function register(ctx: ToolContext) {
  const { server, api, wrap, RO, schoolId, page, view } = ctx;
  server.registerTool(
    "parentsquare_list_message_threads",
    {
      title: "List direct message threads",
      description: "List direct-message / conversation threads (GraphQL DirectMessageThreadList) with last message preview and unread state.",
      inputSchema: {
        view,
        schoolId,
        page,
        pageSize: z.number().int().min(1).max(50).optional().describe("Threads per page (default 15)"),
      },
      annotations: RO,
    },
    wrap(async ({ view, ...a }) => {
      const d = await api.listThreads(a);
      return view === "brief" ? briefThreads(d as any) : d;
    }),
  );

  server.registerTool(
    "parentsquare_get_message_thread",
    {
      title: "Get message thread",
      description:
        "Get a conversation's participants and messages (GraphQL DirectMessageThreadDetails + DirectMessageThreadMessages). Use chatThreadId from list_message_threads. Returns messages oldest-first plus a cursor for older messages.",
      inputSchema: {
        chatThreadId: z.number().int().describe("chatThreadId from list_message_threads"),
        schoolId,
        messagesPerPage: z.number().int().min(1).max(100).optional().describe("Default 25"),
        beforeCursor: z.string().optional().describe("olderMessagesCursor from a previous call to page back"),
      },
      annotations: RO,
    },
    wrap(async (a) => api.getThread(a)),
  );

  server.registerTool(
    "parentsquare_search_messages",
    {
      title: "Search direct messages",
      description: "Full-text search across direct messages (GraphQL DirectMessageSearchMessages; operation taken from the web app bundle, not seen in captured traffic).",
      inputSchema: { query: z.string().min(1), schoolId, page, pageSize: z.number().int().min(1).max(50).optional() },
      annotations: RO,
    },
    wrap(async (a) => api.searchMessages(a)),
  );

  server.registerTool(
    "parentsquare_get_unread_message_count",
    {
      title: "Unread message count",
      description: "Number of unread direct messages (GraphQL DirectMessageUnreadCount).",
      inputSchema: { schoolId },
      annotations: RO,
    },
    wrap(async ({ schoolId }) => ({ unread: await api.unreadCount(schoolId) })),
  );
}
