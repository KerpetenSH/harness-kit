import { expect, test } from "bun:test";
import { importedFile, isBuiltin, packageName, peers, reach, sources, sourceText, specifiers } from "./arch-utils.ts";

const MAIN = "src/index.ts";
const ADAPTERS = "src/ai-sdk/index.ts";
const ADAPTER_FOLDER = "src/ai-sdk/";

test("the package exports the main entry and the adapters entry, each as JavaScript with its declarations", () => {
  const manifest = JSON.parse(sourceText("package.json")) as { exports: Record<string, unknown> };

  expect(manifest.exports).toEqual({
    ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
    "./ai-sdk": { types: "./dist/ai-sdk/index.d.ts", import: "./dist/ai-sdk/index.js" },
  });

  expect(sources("src/**/index.ts")).toEqual([ADAPTERS, MAIN].sort());
});

test("the main entry reaches no file of the adapters and no package but the required peers", () => {
  const { files, packages } = reach(MAIN);

  expect(files.length).toBeGreaterThan(1);
  expect(files.filter((file) => file.startsWith(ADAPTER_FOLDER))).toEqual([]);
  expect(packages).toEqual(peers().required);
});

test("every package the kit imports is a peer dependency, and only the adapters import the optional ones", () => {
  const imported = new Set<string>();
  const outside = new Set<string>();

  for (const file of sources("src/**/*.ts")) {
    for (const specifier of specifiers(file)) {
      if (specifier.startsWith(".") || isBuiltin(specifier)) continue;

      imported.add(packageName(specifier));

      if (!file.startsWith(ADAPTER_FOLDER)) outside.add(packageName(specifier));
    }
  }

  const { required, optional } = peers();

  expect([...imported].sort()).toEqual([...required, ...optional].sort());
  expect([...outside].sort()).toEqual(required);
  expect(reach(ADAPTERS).packages).toEqual([...required, ...optional].sort());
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
