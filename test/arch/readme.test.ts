import { expect, test } from "bun:test";
import { sources, sourceText } from "./arch-utils.ts";

test("the README shows every file of the example as it is in the repository", () => {
  const readme = sourceText("README.md");
  const files = sources("examples/**/*.ts");

  expect(files.length).toBeGreaterThan(0);

  for (const file of files) {
    const shown = [`\`${file}\``, "", "```ts", sourceText(file).trimEnd(), "```"].join("\n");

    expect(readme.includes(shown), `README.md does not show ${file} as it is`).toBe(true);
  }
});
