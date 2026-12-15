#!/usr/bin/env node
/**
 * parentsquare-mcp — unofficial, read-only MCP server for ParentSquare.
 * Uses ParentSquare's private web API / server-rendered pages. Not affiliated with ParentSquare.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as fs from "node:fs";
import * as path from "node:path";
import { ParentSquareApi } from "./api.js";
import { describeError } from "./errors.js";
import { VERSION } from "./version.js";
import type { ToolContext } from "./tools/context.js";
import * as studentsTools from "./tools/students.js";
import * as postsTools from "./tools/posts.js";
import * as messagesTools from "./tools/messages.js";
import * as attendanceTools from "./tools/attendance.js";
import * as calendarTools from "./tools/calendar.js";
import * as signupsTools from "./tools/signups.js";
import * as mediaTools from "./tools/media.js";
import * as directoryTools from "./tools/directory.js";
import * as healthTools from "./tools/health.js";
import * as resourcesTools from "./tools/resources.js";

export { VERSION };

/** Load KEY=VALUE pairs from a .env file (cwd or PARENTSQUARE_ENV_FILE) without overriding existing env. */
export function loadDotEnv() {
  const file = process.env.PARENTSQUARE_ENV_FILE || path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith("#")) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

export function createServer(api = new ParentSquareApi()) {
  const server = new McpServer({ name: "parentsquare-mcp", version: VERSION });

  // Minified JSON by default (compact output).
  const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });
  const fail = (e: unknown) => {
    const d = describeError(e);
    return {
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify({ error: d.error, cause: d.cause, step: d.step, message: d.message, ...(d.fix ? { fix: d.fix } : {}) }) }],
    };
  };
  const wrap: ToolContext["wrap"] =
    (fn) =>
    async (args) => {
      try {
        api.beginCall();
        return ok(await fn(args));
      } catch (e) {
        return fail(e);
      }
    };

  const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
  const schoolId = z.number().int().optional().describe("ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID)");
  const page = z.number().int().min(1).optional().describe("1-based page number");
  const view = z.enum(["full", "brief"]).optional().describe('"full" (default) or "brief": one short line per item');
  const ctx: ToolContext = { server, api, wrap, RO, schoolId, page, view };
  for (const m of [healthTools, studentsTools, postsTools, messagesTools, attendanceTools, calendarTools, signupsTools, mediaTools, directoryTools, resourcesTools]) m.register(ctx);
  return server;
}
async function main() {
  loadDotEnv();
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.error(
      "parentsquare-mcp — unofficial read-only ParentSquare MCP server\n\nUsage:\n  parentsquare-mcp            run over stdio (default)\n  parentsquare-mcp --http [--port 3333]   run Streamable HTTP on 127.0.0.1 (endpoint /mcp)\n\nEnv: PARENTSQUARE_EMAIL + PARENTSQUARE_PASSWORD, or PARENTSQUARE_SESSION_COOKIE. See README.",
    );
    return;
  }
  if (args.includes("--version") || args.includes("-v")) {
    console.log(VERSION);
    return;
  }
  if (args.includes("--http")) {
    const portIdx = args.indexOf("--port");
    const port = Number((portIdx >= 0 && args[portIdx + 1]) || process.env.PORT || 3333);
    const { StreamableHTTPServerTransport } = await import("@modelcontextprotocol/sdk/server/streamableHttp.js");
    const http = await import("node:http");
    const srv = http.createServer(async (req, res) => {
      if (!req.url?.startsWith("/mcp")) {
        res.writeHead(404).end();
        return;
      }
      if (req.method !== "POST") {
        res.writeHead(405, { allow: "POST" }).end();
        return;
      }
      let body = "";
      for await (const chunk of req) body += chunk;
      let parsed: unknown;
      try {
        parsed = body ? JSON.parse(body) : undefined;
      } catch {
        res.writeHead(400).end();
        return;
      }
      // stateless: new server+transport per request
      const server = createServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        transport.close();
        server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, parsed);
    });
    srv.listen(port, "127.0.0.1", () => console.error(`parentsquare-mcp Streamable HTTP listening on http://127.0.0.1:${port}/mcp`));
    return;
  }
  const server = createServer();
  await server.connect(new StdioServerTransport());
  console.error("parentsquare-mcp running on stdio");
}

// Only start when run as the executable (not when imported by tests).
const entry = process.argv[1] ? fs.realpathSync(process.argv[1]) : "";
if (entry && /index\.js$/.test(entry) && fs.realpathSync(new URL(import.meta.url).pathname) === entry) {
  main().catch((e) => {
    console.error(describeError(e).message);
    process.exit(1);
  });
}
