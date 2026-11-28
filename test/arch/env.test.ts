import { expect, test } from "bun:test";
import { sources, sourceText } from "./arch-utils.ts";

const ENV =
  /\bBun\s*\.\s*env\b|\bprocess\s*\[\s*["'`]env["'`]\s*\]|\bfrom\s*["'](?:node:)?process["']|\bimport\s*\(\s*["'](?:node:)?process["']\s*\)/;

test("the kit never reads the environment", () => {
  const files = sources("src/**/*.ts");

  expect(files.length).toBeGreaterThan(0);
  expect(files.filter((path) => ENV.test(sourceText(path)))).toEqual([]);
});
