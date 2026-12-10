import { describe, expect, test } from "bun:test";
import { capturingLogger, limits, log, mockClient, noRun, promptText } from "../harness-kit-utils.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";

const read = (path: string) => ({ name: "read_file", input: { path } });

const CLOSING =
  "You cannot call a tool any more in this turn. Write your reply now: what you did, what you found and what is left.";

function options(mock: ReturnType<typeof mockClient>, limitOverrides = {}) {
  return { llm: mock.client, run: noRun(), limits: limits(limitOverrides), now: () => 0, log };
}

describe("a run that answers with text", () => {
  test("the text the model ends the tool phase with is the answer, and no final call is made", async () => {
    const mock = mockClient([{ toolCalls: [read("a.ts")] }, { text: "There is one file." }]);
    const captured = capturingLogger();

    const run = await new ChatTestHarness().runText("demo", { ...options(mock), log: captured.log });

    expect(run).toMatchObject({
      value: "There is one file.",
      partialReason: undefined,
      error: undefined,
      toolCalls: 1,
      steps: 2,
      assignments: [],
    });

    expect(mock.calls.length).toBe(2);
    expect(run.totals.calls).toBe(2);
    expect(mock.calls[0]?.responseFormat).toBeUndefined();

    expect(captured.lines.filter((line) => line.message === "text answer")).toEqual([
      {
        level: "info",
        message: "text answer",
        fields: { harness: "chat", source: "closing_step", ok: true, partial: undefined },
      },
    ]);
  });

  test("a run with an answer format still refuses a harness without one", async () => {
    const mock = mockClient([{ text: "hello" }]);

    await expect(new ChatTestHarness().run("demo", options(mock))).rejects.toThrow(
      "the harness chat has no output and finalizeRequest, so it has no final answer; give it both, or run it with a notebook",
    );

    expect(mock.calls.length).toBe(0);
  });

  test("a tool phase the tool call budget cut is answered by one reply call without tools", async () => {
    const mock = mockClient([
      { toolCalls: [read("a.ts"), read("b.ts")] },
      [{ text: "I read a.ts and ran out of calls." }, { input: 70, output: 9 }],
    ]);

    const run = await new ChatTestHarness().runText("demo", options(mock, { maxToolCalls: 1 }));

    expect(run).toMatchObject({
      value: "I read a.ts and ran out of calls.",
      partialReason: "tool_call_budget",
      error: undefined,
      toolCalls: 1,
      steps: 1,
    });

    expect(mock.calls.length).toBe(2);
    expect(mock.calls[1]?.toolChoice).toEqual({ type: "none" });
    expect(promptText(mock.calls[1])).toContain(CLOSING);
    expect(promptText(mock.calls[1])).toContain("not run: the tool call budget is used up");
    expect(run.usage.map((call) => call.inputTokens)).toEqual([100, 70]);
  });

  test("a reply call that gives no text leaves the run without a value and says why", async () => {
    const mock = mockClient([{ toolCalls: [read("a.ts"), read("b.ts")] }, { text: "  " }]);
    const run = await new ChatTestHarness().runText("demo", options(mock, { maxToolCalls: 1 }));

    expect(run).toMatchObject({
      value: undefined,
      partialReason: "tool_call_budget",
      error: "the model wrote no reply",
    });
  });

  test("a model step that fails gives no reply and makes no further call", async () => {
    const mock = mockClient([{ error: new Error("the provider is down") }]);
    const run = await new ChatTestHarness().runText("demo", options(mock));

    expect(run).toMatchObject({ value: undefined, partialReason: "model_error", error: "the provider is down" });
    expect(mock.calls.length).toBe(1);
  });

  test("a reply the output limit cut off is given as it is, with the reason", async () => {
    const mock = mockClient([{ text: "The first half of", finish: "length" }]);
    const run = await new ChatTestHarness().runText("demo", options(mock));

    expect(run).toMatchObject({
      value: "The first half of",
      partialReason: "model_error",
      error: "the model's reply was cut off at its output limit before it ended the run",
    });
  });
});
