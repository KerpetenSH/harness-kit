import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readManifest, tarballName, unresolvedImports } from "../../scripts/smoke/smoke-utils.ts";

const root = join(import.meta.dir, "..", "..");
const dirs: string[] = [];

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "smoke-"));

  dirs.push(dir);

  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }

  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("smoke test helpers", () => {
  test("reads the entry points and splits the peers of this package", () => {
    const manifest = readManifest(root);

    expect(Object.keys(manifest.entries)).toEqual([".", "./ai-sdk", "./mcp"]);
    expect(manifest.requiredPeers).toEqual(["@asenajs/ioc", "zod"]);

    expect(manifest.optionalPeers).toEqual([
      "@ai-sdk/anthropic",
      "@ai-sdk/openai",
      "@modelcontextprotocol/client",
      "@openrouter/ai-sdk-provider",
      "ai",
    ]);

    expect(tarballName(manifest.name, "1.2.3")).toBe("kerpetensh-harness-kit-1.2.3.tgz");
  });

  test("refuses a package with dependencies of its own", () => {
    const dir = folder({ "package.json": JSON.stringify({ name: "a", version: "1.0.0", dependencies: { zod: "4" } }) });

    expect(() => readManifest(dir)).toThrow("every package the kit imports is a peer dependency");
  });

  test("finds the relative imports of JavaScript and declaration files that lead to no file", () => {
    const dir = folder({
      "index.js": 'export { A } from "./A.js";\nexport { B } from "./B.js";\n',
      "index.d.ts": 'export { A } from "./A.ts";\nexport { B } from "./B.ts";\nimport type { z } from "zod";\n',
      "A.js": "export class A {}\n",
      "A.d.ts": 'export declare class A {}\nexport type C = import("./types/c.ts").C | import("./types/d.ts").D;\n',
      "types/c.d.ts": "export type C = string;\n",
    });

    expect(unresolvedImports(dir).sort()).toEqual([
      "A.d.ts imports ./types/d.ts",
      "index.d.ts imports ./B.ts",
      "index.js imports ./B.js",
    ]);
  });

  test("refuses a folder without JavaScript and declaration files", () => {
    expect(() => unresolvedImports(folder({ "readme.txt": "x" }))).toThrow("holds no JavaScript");
  });
});
