import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LlmAdapter } from "@kerpetensh/harness-kit";
import { summarize } from "../../examples/summary/summary-utils";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("the main entry alone runs the example with a hand-written model adapter", async () => {
  const dir = mkdtempSync(join(tmpdir(), "harness-kit-main-entry-"));
  const path = join(dir, "note.txt");
  const other = join(dir, "other.txt");
  const read: unknown[] = [];
  const refused: unknown[] = [];

  dirs.push(dir);
  writeFileSync(path, "Harnesses are models with tools.");
  writeFileSync(other, "Another file.");

  const llm: LlmAdapter = {
    provider: "none",
    model: "hand-written",
    start: () => ({
      runTools: async (hooks) => {
        refused.push(await hooks.runTool({ id: "call-0", name: "read_file", input: { path: other } }));

        const result = await hooks.runTool({ id: "call-1", name: "read_file", input: {} });

        read.push(result.output);

        return { ok: true, steps: 1 };
      },
      closingAnswer: async () => undefined,
      finalize: async (_request, output) => ({
        ok: true,
        value: output.parse({ summary: `The file says: ${String(read[0])}` }),
        usage: [],
      }),
    }),
  };

  const quiet = () => {};

  expect(await summarize({ path, llm, log: { debug: quiet, info: quiet, warn: quiet } })).toBe(
    "The file says: Harnesses are models with tools.",
  );

  expect(refused).toHaveLength(1);
  expect(JSON.stringify(refused)).not.toContain("Another file.");
});
