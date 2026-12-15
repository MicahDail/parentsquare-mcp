/** links, documents and Attendance Plus tools. */
import { z } from "zod";
import type { ToolContext } from "./context.js";

export function register(ctx: ToolContext) {
  const { server, api, wrap, RO, schoolId } = ctx;

  server.registerTool(
    "parentsquare_list_links",
    {
      title: "List links",
      description:
        "Links page (/schools/:id/links): links the school, classes or groups posted (title, URL, owner, level), each tagged with scope and students. Default is the school Links page (one request) plus the list of class/group Links pages; includeClassesAndGroups=true also reads those pages, or pass sectionId / groupId for one of them.",
      inputSchema: {
        schoolId,
        sectionId: z.number().int().optional().describe("Read a class Links page (/sections/:id/links)"),
        groupId: z.number().int().optional().describe("Read a group Links page (/groups/:id/links)"),
        includeClassesAndGroups: z.boolean().optional().describe("Also read every class and group Links page listed on the school page"),
      },
      annotations: RO,
    },
    wrap(async (a) => api.listLinks(a)),
  );

  server.registerTool(
    "parentsquare_list_documents",
    {
      title: "List documents",
      description:
        "Documents page (/schools/:id/secure_documents, GraphQL ParentSecureDocumentsView): documents sent to the parent, with title, sent date, student, signature requirement, deadline, signed status and view / review-and-sign links. Metadata and URLs only; file contents are not downloaded and nothing is signed. Paging: limit (default 50) + offset; nextOffset is null on the last page.",
      inputSchema: {
        schoolId,
        status: z.enum(["all", "pending", "signed"]).optional().describe('"pending" = signature required and not signed'),
        includeBody: z.boolean().optional().describe("Include the document message text (default false)"),
        language: z.string().optional().describe('Language code for titles/body, default "en"'),
        limit: z.number().int().min(1).max(200).optional().describe("Default 50"),
        offset: z.number().int().min(0).optional().describe("nextOffset from a previous call"),
      },
      annotations: RO,
    },
    wrap(async (a) => api.listDocuments(a)),
  );

  server.registerTool(
    "parentsquare_get_attendance_plus",
    {
      title: "Get school-recorded attendance (Attendance Plus)",
      description:
        "Attendance Plus (school-recorded attendance from the student information system), per student: school year, days enrolled, days absent, excused/unexcused absences, tardies, attendance rate, longest streak, most-missed weekdays, and absence history grouped by date with day-level and period-level records. Returns every child on the account (default: the active school year). 4 requests per student (2 with includeHistory=false). Different from parentsquare_get_attendance, which lists absences the parent reported.",
      inputSchema: {
        schoolId,
        schoolYearId: z.number().int().optional().describe("School year id from a previous call (default: active year)"),
        includeHistory: z.boolean().optional().describe("Include absence history (default true)"),
      },
      annotations: RO,
    },
    wrap(async (a) => api.getAttendancePlus(a)),
  );
}
