/** calendar tools. */
import { briefEvents } from "./brief.js";
import { z } from "zod";
import type { ToolContext } from "./context.js";

export function register(ctx: ToolContext) {
  const { server, api, wrap, RO, schoolId, page, view } = ctx;
  server.registerTool(
    "parentsquare_list_events",
    {
      title: "List calendar events",
      description:
        "Calendar events in a date range, merged from district, school, class and group calendars (JSON endpoints /schools/:id/{district,school,class,group}-events). Dates are YYYY-MM-DD; default is today through +30 days. Each event has a scope (district | school | class:<name> | group:<name>). Returns events for all children on the account.",
      inputSchema: {
        view,
        schoolId,
        start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Start date YYYY-MM-DD"),
        end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("End date YYYY-MM-DD"),
        timeZone: z.string().optional().describe("IANA time zone, default America/Chicago"),
      },
      annotations: RO,
    },
    wrap(async ({ view, ...a }) => {
      const d = await api.listEvents(a);
      return view === "brief" ? briefEvents(d as any) : d;
    }),
  );

  server.registerTool(
    "parentsquare_get_event",
    {
      title: "Get event",
      description: "Get an event's detail page (events are feed posts: /feeds/:id) with description, date/time, audience and attachments.",
      inputSchema: { feedId: z.number().int().describe("Event id from list_events (ParentSquare-origin events)") },
      annotations: RO,
    },
    wrap(async ({ feedId }) => api.getPost(feedId)),
  );

  server.registerTool(
    "parentsquare_get_calendar_ics",
    {
      title: "Get calendar iCalendar feed",
      description:
        "Download the school's iCalendar feed (/schools/:id/calendars.ics, login-only) and return its events as compact JSON (uid, summary, start, end, all_day, location, description, url, categories), optionally filtered to a date range; or the raw ICS text with format=raw. Returns events for all children on the account.",
      inputSchema: {
        schoolId,
        start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Only events on/after this date (YYYY-MM-DD)"),
        end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Only events on/before this date (YYYY-MM-DD)"),
        format: z.enum(["events", "raw"]).optional().describe('"events" (default) parsed JSON, or "raw" ICS text'),
      },
      annotations: RO,
    },
    wrap(async (a) => api.getCalendarIcs(a)),
  );
}
