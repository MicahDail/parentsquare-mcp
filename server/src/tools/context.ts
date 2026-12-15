import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import type { ParentSquareApi } from "../api.js";

export interface ToolContext {
  server: McpServer;
  api: ParentSquareApi;
  wrap: <T>(fn: (args: T) => Promise<unknown>) => (args: T) => Promise<any>;
  RO: { readOnlyHint: true; destructiveHint: false; idempotentHint: true; openWorldHint: true };
  schoolId: z.ZodOptional<z.ZodNumber>;
  page: z.ZodOptional<z.ZodNumber>;
  view: z.ZodOptional<z.ZodEnum<{ full: "full"; brief: "brief" }>>;
}
