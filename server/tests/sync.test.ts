import { describe, test, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const serverDir = path.resolve(__dirname, "..");
const repoDir = path.resolve(serverDir, "..");
const read = (p: string) => fs.readFileSync(p, "utf8");
const pkg = JSON.parse(read(path.join(serverDir, "package.json")));

function srcFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? srcFiles(path.join(dir, d.name)) : d.name.endsWith(".ts") ? [path.join(dir, d.name)] : []));
}

async function withServer<T>(fn: (c: Client) => Promise<T>, env: Record<string, string | undefined> = {}): Promise<T> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "psq-boot-"));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(serverDir, "dist", "index.js")],
    cwd: home,
    env: { PATH: process.env.PATH || "", HOME: home, PARENTSQUARE_ENV_FILE: path.join(home, "none.env"), ...env } as Record<string, string>,
    stderr: "pipe",
  });
  const c = new Client({ name: "sync", version: "0" });
  await c.connect(transport);
  try {
    return await fn(c);
  } finally {
    await c.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

const built = fs.existsSync(path.join(serverDir, "dist", "index.js"));

describe("docs / version / tool sync", () => {
  test("version is the same in package.json, VERSION, openapi.yaml, manifest.json and CHANGELOG", async () => {
    const { VERSION } = await import("../src/version.js");
    expect(VERSION).toBe(pkg.version);
    expect(read(path.join(repoDir, "docs", "openapi.yaml"))).toMatch(new RegExp("^  version: " + pkg.version.replace(/\./g, "\\.") + "( #.*)?$", "m"));
    const manifest = JSON.parse(read(path.join(serverDir, "manifest.json")));
    expect(manifest.version).toBe(pkg.version);
    expect(read(path.join(repoDir, "CHANGELOG.md"))).toContain("## [" + pkg.version + "]");
  });

  test.skipIf(!built)("README tool table lists exactly the registered tools", async () => {
    const names = await withServer(async (c) => (await c.listTools()).tools.map((t) => t.name).sort());
    const full = read(path.join(serverDir, "README.md"));
    const readme = full.slice(full.indexOf("\n## Tools\n"), full.indexOf("\n## Tool reference"));
    const rows = [...readme.matchAll(/^\| `(parentsquare_[a-z_]+)` \|/gm)].map((m) => m[1]).sort();
    expect(rows).toEqual(names);
    const manifest = JSON.parse(read(path.join(serverDir, "manifest.json")));
    if (Array.isArray(manifest.tools)) expect(manifest.tools.map((t: any) => t.name).sort()).toEqual(names);
  });

  test.skipIf(!built)("every tool has annotations; all read-only except submit_login_code", async () => {
    const tools = await withServer(async (c) => (await c.listTools()).tools);
    for (const t of tools) {
      expect(t.annotations, t.name).toBeDefined();
      expect(t.annotations!.openWorldHint, t.name).toBe(true);
      expect(t.annotations!.readOnlyHint, t.name).toBe(t.name !== "parentsquare_submit_login_code");
    }
  });

  test.skipIf(!built)("stdio server boots and lists tools with no credentials", async () => {
    const tools = await withServer(async (c) => (await c.listTools()).tools);
    expect(tools.length).toBeGreaterThanOrEqual(24);
    const r: any = await withServer((c) => c.callTool({ name: "parentsquare_list_students", arguments: {} }));
    expect(r.isError).toBe(true);
    expect(JSON.parse(r.content[0].text).cause).toBe("credential_missing");
  });

  test("every env var read by src is documented in the README, and vice versa", () => {
    const used = new Set<string>();
    for (const f of srcFiles(path.join(serverDir, "src"))) {
      for (const m of read(f).matchAll(/process\.env\.(PARENTSQUARE_[A-Z0-9_]+|PORT|XDG_CACHE_HOME)/g)) used.add(m[1]);
      for (const m of read(f).matchAll(/(?:num|envMs)\("(PARENTSQUARE_[A-Z0-9_]+)"/g)) used.add(m[1]);
    }
    const readme = read(path.join(serverDir, "README.md"));
    const documented = new Set([...readme.matchAll(/\b(PARENTSQUARE_[A-Z0-9_]+|PORT|XDG_CACHE_HOME)\b/g)].map((m) => m[1]));
    const undocumented = [...used].filter((v) => !documented.has(v));
    const unused = [...documented].filter((v) => !used.has(v));
    expect({ undocumented, unused }).toEqual({ undocumented: [], unused: [] });
  });

  test("no tool accepts a student filter", async () => {
    if (!built) return;
    const tools = await withServer(async (c) => (await c.listTools()).tools);
    const bad = tools.filter((t) => Object.keys((t.inputSchema as any)?.properties || {}).some((k) => /^student/i.test(k)));
    expect(bad).toEqual([]);
  });
});

describe("npm-ready package docs", () => {
  const readme = () => read(path.join(serverDir, "README.md"));
  const relTargets = (md: string) =>
    [...md.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]).filter((t) => !/^(https?:|mailto:|#)/.test(t));

  test("packaged docs are identical to the repository docs", () => {
    for (const f of ["API-MAP.md", "openapi.yaml"]) {
      expect(read(path.join(serverDir, "docs", f)), f).toBe(read(path.join(repoDir, "docs", f)));
    }
    expect(read(path.join(serverDir, "CHANGELOG.md"))).toBe(read(path.join(repoDir, "CHANGELOG.md")));
  });

  test("README relative links point to files shipped in the package", () => {
    const files: string[] = pkg.files;
    for (const t of relTargets(readme())) {
      const top = t.replace(/^\.\//, "").split("/")[0];
      expect([...files, "package.json"], t).toContain(top);
      expect(fs.existsSync(path.join(serverDir, t)), t).toBe(true);
    }
    expect(readme()).toContain("](docs/API-MAP.md)");
    expect(readme()).toContain("](docs/openapi.yaml)");
    expect(readme()).toContain("](CHANGELOG.md)");
  });

  test("README has no repository links, clone steps or CI badge, and uses npx in client configs", () => {
    const md = readme();
    expect(md).not.toMatch(/github\.com/i);
    expect(md).not.toMatch(/git clone/);
    expect(md).not.toMatch(/actions\/workflows/);
    expect(md).not.toMatch(/absolute\/path\/to/);
    expect((md.match(/npx", "-y", "parentsquare-mcp/g) || []).length).toBeGreaterThanOrEqual(2);
  });

  test("package.json and manifest.json point to this repository, and the package is publishable", () => {
    const repo = "MicahDail/" + pkg.name;
    expect(pkg.repository).toEqual({ type: "git", url: "git+https://github.com/" + repo + ".git", directory: "server" });
    expect(pkg.homepage).toBe("https://github.com/" + repo + "#readme");
    expect(pkg.bugs).toEqual({ url: "https://github.com/" + repo + "/issues" });
    expect(pkg.private).toBeUndefined();
    expect(pkg.publishConfig).toEqual({ access: "public" });
    expect(Array.isArray(pkg.keywords) && pkg.keywords.length > 0).toBe(true);
    const manifest = JSON.parse(read(path.join(serverDir, "manifest.json")));
    expect(manifest.repository).toEqual({ type: "git", url: "https://github.com/" + repo });
  });
});
