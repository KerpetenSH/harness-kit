import { expect, test } from "bun:test";
import { sources, sourceText } from "./arch-utils.ts";

const SPAWNER = "src/capability/ProcessCapability.ts";
const PROCESS = /\bBun\s*\.\s*(spawn|spawnSync|\$)|child_process|\bfrom\s*["']bun["']|\bimport\s*\(\s*["']bun["']\s*\)/;

test("only ProcessCapability starts processes", () => {
  const files = sources("src/**/*.ts");

  expect(files).toContain(SPAWNER);
  expect(files.filter((path) => PROCESS.test(sourceText(path)))).toEqual([SPAWNER]);
});
