import { beforeEach, describe, expect, test } from "bun:test";
import { Run } from "../../src/index.ts";
import { Marker } from "../capability/Marker.ts";
import { capturingLogger, limits, mockClient, promptText, toolAnswers } from "../harness-kit-utils.ts";
import { LateTool } from "../tool/LateTool.ts";
import { LateHarness } from "./LateHarness.ts";

const STEP_MS = 60;

const LATE_MS = 150;

const UNFINISHED = "late did not finish before the time limit; give your final answer now";

const late = (input: { waitMs?: number; fail?: boolean }) => ({ name: "late", input });

function started(script: Parameters<typeof mockClient>[0], stepMs = STEP_MS, harness = new LateHarness()) {
  const mock = mockClient(script);
  const captured = capturingLogger();
  const start = Date.now();

  const result = harness.run("request", {
    llm: mock.client,
    run: new Run({ group: "all", every: true }, { test: true }).give(Marker, new Marker(7)),
    limits: limits({ stepDeadline: start + stepMs, finalizeDeadline: start + 60_000 }),
    now: Date.now,
    log: captured.log,
  });

  return { result, mock, lines: captured.lines, start };
}

/**
 * Runs the harness with one tool call that ends `LATE_MS` after its start, past the step deadline, then waits for
 * that end and checks that it changed nothing of the finished run.
 */
async function leftBehind(input: { waitMs: number; fail?: boolean }, ended: string): Promise<void> {
  const { result, mock, lines } = started([{ toolCalls: [late(input)] }, { text: '{"n":2}' }]);
  const r = await result;
  const usage = structuredClone(r.usage);
  const logged = lines.length;

  expect(LateTool.ended).toEqual([]);
  expect(r).toMatchObject({ value: { n: 2 }, partialReason: "time_budget", toolCalls: 1, steps: 1 });

  await Bun.sleep(LATE_MS);

  expect(LateTool.ended).toEqual([ended]);
  expect(r.usage).toEqual(usage);
  expect(r.usage.map((call) => call.inputTokens)).toEqual([100, 100]);
  expect(lines.length).toBe(logged);
  expect(lines.filter((line) => line.message === "tool call")).toEqual([]);
  expect(mock.calls.length).toBe(2);

  const answers = toolAnswers(mock.calls[1]);

  expect(answers.calls.length).toBe(1);
  expect(Object.values(answers.results)).toEqual([1]);
  expect(promptText(mock.calls[1])).toContain(UNFINISHED);
  expect(promptText(mock.calls[1])).not.toContain("waited");
  expect(promptText(mock.calls[1])).not.toContain("the late tool failed");
}

beforeEach(() => {
  LateTool.ended.length = 0;
});

describe("a tool call and the step deadline", () => {
  test("a tool that never finishes is left behind at the step deadline and the run gives its final answer", async () => {
    const { result, mock, lines, start } = started([{ toolCalls: [late({})] }, { text: '{"n":1}' }]);
    const r = await result;

    expect(Date.now() - start).toBeLessThan(1_000);

    expect(r).toMatchObject({
      value: { n: 1 },
      partialReason: "time_budget",
      error: undefined,
      toolCalls: 1,
      steps: 1,
    });

    expect(mock.calls.length).toBe(2);
    expect(promptText(mock.calls[1])).toContain(UNFINISHED);
    expect(Object.values(toolAnswers(mock.calls[1]).results)).toEqual([1]);

    expect(lines.filter((line) => line.level === "warn")).toEqual([
      { level: "warn", message: "tool call timed out", fields: { harness: "late", tool: "late", input: "", calls: 1 } },
      { level: "warn", message: "agent stopped early", fields: { reason: "time_budget", steps: 1, tool_calls: 1 } },
    ]);

    expect(lines.filter((line) => line.message === "tool call")).toEqual([]);
  }, 3_000);

  test("a tool that finishes after the deadline changes nothing of the run, and still reads its run's capability", async () => {
    await leftBehind({ waitMs: LATE_MS }, "done:7");
  }, 3_000);

  test("a tool that throws after the deadline changes nothing of the run", async () => {
    await leftBehind({ waitMs: LATE_MS, fail: true }, "failed:7");
  }, 3_000);

  test("a tool call the run cannot make ready after the deadline is dropped and no rejection is left unhandled", async () => {
    const harness = new LateHarness();
    const toolbox = harness.toolbox.bind(harness);
    const failed: string[] = [];

    harness.toolbox = (run) => {
      const box = toolbox(run);

      box.execute = async () => {
        await Bun.sleep(LATE_MS);
        failed.push("thrown");

        throw new Error("the run could not make the tool ready");
      };

      return box;
    };

    const { result, mock } = started([{ toolCalls: [late({})] }, { text: '{"n":3}' }], STEP_MS, harness);

    expect(await result).toMatchObject({ value: { n: 3 }, partialReason: "time_budget", toolCalls: 1 });
    expect(failed).toEqual([]);

    await Bun.sleep(LATE_MS);

    expect(failed).toEqual(["thrown"]);
    expect(mock.calls.length).toBe(2);
    expect(promptText(mock.calls[1])).toContain(UNFINISHED);
  }, 3_000);

  test("a tool that finishes before the deadline gives its result as without a deadline", async () => {
    const { result, mock, lines } = started(
      [{ toolCalls: [late({ waitMs: 5 })] }, { text: "done" }, { text: '{"n":4}' }],
      30_000,
    );

    expect(await result).toMatchObject({ value: { n: 4 }, partialReason: undefined, toolCalls: 1, steps: 2 });
    expect(LateTool.ended).toEqual(["done:7"]);
    expect(promptText(mock.calls[1])).toContain('"waited":5');
    expect(lines.filter((line) => line.level === "warn")).toEqual([]);

    expect(lines.find((line) => line.message === "tool call")?.fields).toEqual({
      harness: "late",
      tool: "late",
      input: "waitMs=5",
      ok: true,
      calls: 1,
    });
  });
});
