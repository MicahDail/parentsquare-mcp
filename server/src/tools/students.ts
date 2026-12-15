/** students tools. */
import { z } from "zod";
import type { ToolContext } from "./context.js";

export function register(ctx: ToolContext) {
  const { server, api, wrap, RO, schoolId, page } = ctx;
  server.registerTool(
    "parentsquare_list_schools_and_students",
    {
      title: "List schools and students",
      description:
        "Account overview: signed-in user, schools, students (ids, grades, dashboard links), and the classes/groups the parent belongs to. Start here to discover ids.",
      inputSchema: {},
      annotations: RO,
    },
    wrap(async () => api.overview()),
  );

  server.registerTool(
    "parentsquare_list_students",
    {
      title: "List students (children)",
      description:
        "One entry per child on the account: student id, name, grade, school (id + name), dashboard URL, classes/sections (id, name, teachers) and groups (id, name). Classes come from each student's dashboard matched by name to the navigation's class links; groups come from the Groups page GraphQL query filtered by student.",
      inputSchema: { refresh: z.boolean().optional().describe("Force a roster rebuild (default: use the cached roster)") },
      annotations: RO,
    },
    wrap(async ({ refresh }) => api.listStudents(!!refresh)),
  );

  server.registerTool(
    "parentsquare_list_groups",
    {
      title: "List groups",
      description:
        "All groups on the account (GraphQL GetGroups without a student filter, one call), each tagged with `students`: the children the group belongs to, joined by the server from its roster cache.",
      inputSchema: { schoolId },
      annotations: RO,
    },
    wrap(async ({ schoolId }) => api.listGroups(schoolId)),
  );
}
