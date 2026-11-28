import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AiSdkAdapter } from "@kerpetensh/harness-kit/ai-sdk";
import { MockLanguageModelV4 } from "ai/test";
import { summarize } from "../../examples/summary/summary-utils";
import { scriptedAnswer } from "./package-utils";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("the README example reads the file through its tool and gives the model's summary", async () => {
  const dir = mkdtempSync(join(tmpdir(), "harness-kit-example-"));
  const path = join(dir, "note.txt");

  dirs.push(dir);
  writeFileSync(path, "Harnesses are models with tools.");

  const script = [
    scriptedAnswer([
      { type: "tool-call", toolCallId: "call-1", toolName: "read_file", input: JSON.stringify({ path }) },
    ]),
    scriptedAnswer([{ type: "text", text: "I read the file." }]),
    scriptedAnswer([{ type: "text", text: JSON.stringify({ summary: "A note about harnesses." }) }]),
  ];

  const model = new MockLanguageModelV4({
    provider: "example",
    modelId: "scripted",
    doGenerate: async () => {
      const next = script.shift();

      if (next === undefined) throw new Error("the scripted model has no more answers");

      return next;
    },
  });

  const llm = new AiSdkAdapter({ model, provider: "anthropic", modelId: "scripted", maxRetries: 0 });
  const quiet = () => {};

  const summary = await summarize({ path, llm, log: { debug: quiet, info: quiet, warn: quiet } });

  expect(summary).toBe("A note about harnesses.");
  expect(script).toEqual([]);
  expect(JSON.stringify(model.doGenerateCalls[1]?.prompt)).toContain("Harnesses are models with tools.");
});

test("AiSdkAdapter.fromSettings builds a model adapter from a provider, a model name and an API key", () => {
  const llm = AiSdkAdapter.fromSettings({ provider: "anthropic", model: "some-model", apiKey: "key", zdr: false });

  expect(llm.provider).toBe("anthropic");
  expect(llm.model).toBe("some-model");
});
