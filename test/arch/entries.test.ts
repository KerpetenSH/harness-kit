import { expect, test } from "bun:test";
import { importedFile, isBuiltin, packageName, peers, reach, sources, sourceText, specifiers } from "./arch-utils.ts";

const MAIN = "src/index.ts";
const ADAPTERS = "src/ai-sdk/index.ts";
const ADAPTER_FOLDER = "src/ai-sdk/";
const MCP = "src/mcp/index.ts";
const MCP_FOLDER = "src/mcp/";
const ADAPTER_PEERS = ["@ai-sdk/anthropic", "@ai-sdk/openai", "@openrouter/ai-sdk-provider", "ai"];
const MCP_PEERS = ["@modelcontextprotocol/client"];

test("the package exports the main entry, the adapters entry and the MCP entry, each as JavaScript with its declarations", () => {
  const manifest = JSON.parse(sourceText("package.json")) as { exports: Record<string, unknown> };

  expect(manifest.exports).toEqual({
    ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
    "./ai-sdk": { types: "./dist/ai-sdk/index.d.ts", import: "./dist/ai-sdk/index.js" },
    "./mcp": { types: "./dist/mcp/index.d.ts", import: "./dist/mcp/index.js" },
  });

  expect(sources("src/**/index.ts")).toEqual([ADAPTERS, MAIN, MCP].sort());
});

test("the main entry reaches no file of the adapters or the MCP entry and no package but the required peers", () => {
  const { files, packages } = reach(MAIN);

  expect(files.length).toBeGreaterThan(1);
  expect(files.filter((file) => file.startsWith(ADAPTER_FOLDER) || file.startsWith(MCP_FOLDER))).toEqual([]);
  expect(packages).toEqual(peers().required);
});

test("the MCP entry reaches no file of the adapters and no optional package but the MCP client", () => {
  const { files, packages } = reach(MCP);

  expect(files.filter((file) => file.startsWith(ADAPTER_FOLDER))).toEqual([]);
  expect(packages).toEqual([...peers().required, ...MCP_PEERS].sort());
});

test("every package the kit imports is a peer dependency, and only its own entry imports an optional one", () => {
  const imported = new Set<string>();
  const outside = new Set<string>();
  const misplaced: string[] = [];

  for (const file of sources("src/**/*.ts")) {
    for (const specifier of specifiers(file)) {
      if (specifier.startsWith(".") || isBuiltin(specifier)) continue;

      const name = packageName(specifier);

      imported.add(name);

      if (!file.startsWith(ADAPTER_FOLDER) && !file.startsWith(MCP_FOLDER)) outside.add(name);
      if (ADAPTER_PEERS.includes(name) && !file.startsWith(ADAPTER_FOLDER)) misplaced.push(`${file} imports ${name}`);
      if (MCP_PEERS.includes(name) && !file.startsWith(MCP_FOLDER)) misplaced.push(`${file} imports ${name}`);
    }
  }

  const { required, optional } = peers();

  expect(optional).toEqual([...ADAPTER_PEERS, ...MCP_PEERS].sort());
  expect([...imported].sort()).toEqual([...required, ...optional].sort());
  expect([...outside].sort()).toEqual(required);
  expect(misplaced).toEqual([]);
  expect(reach(ADAPTERS).packages).toEqual([...required, ...ADAPTER_PEERS].sort());
});

test("the kit's sources import no file outside src/", () => {
  const leaving: string[] = [];

  for (const file of sources("src/**/*.ts")) {
    for (const specifier of specifiers(file)) {
      if (specifier.startsWith(".") && !importedFile(file, specifier).startsWith("src/")) {
        leaving.push(`${file} imports ${specifier}`);
      }
    }
  }

  expect(leaving).toEqual([]);
});

test("the examples and the package tests take the kit by its package name, as a user of the package does", () => {
  const files = [...sources("examples/**/*.ts"), ...sources("test/package/**/*.ts")];
  const reaching: string[] = [];

  expect(files.length).toBeGreaterThan(0);

  for (const file of files) {
    for (const specifier of specifiers(file)) {
      if (!specifier.startsWith(".")) continue;

      const target = importedFile(file, specifier);

      if (!target.startsWith("examples/") && !target.startsWith("test/package/")) {
        reaching.push(`${file} imports ${specifier}`);
      }

      if (/\.ts$/.test(specifier)) reaching.push(`${file} imports ${specifier} with its .ts extension`);
    }
  }

  expect(reaching).toEqual([]);
});
