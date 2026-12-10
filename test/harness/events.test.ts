import { describe, expect, test } from "bun:test";
import type { HarnessEvents } from "../../src/index.ts";
import { limits, log, mockClient, noRun } from "../harness-kit-utils.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";
import { TestHarness } from "./TestHarness.ts";

const read = (path: string) => ({ name: "read_file", input: { path } });

function recording(): { readonly events: HarnessEvents; readonly seen: string[] } {
  const seen: string[] = [];

  const events: HarnessEvents = {
    onText: (delta) => seen.push(`text:${delta}`),
    onToolStart: (call) => seen.push(`start:${call.name}:${JSON.stringify(call.input)}`),
    onToolEnd: (call, result) => seen.push(`end:${call.name}:${JSON.stringify(result.output)}:${result.isError}`),
    onStep: (usage) => seen.push(`step:${usage.inputTokens}`),
  };

  return { events, seen };
}

function options(mock: ReturnType<typeof mockClient>, events: HarnessEvents, limitOverrides = {}) {
  return { llm: mock.client, run: noRun(), limits: limits(limitOverrides), now: () => 0, log, events };
}

describe("the events of a run", () => {
  test("the text arrives in pieces, a tool call is told before and after it runs, and every step is told", async () => {
    const mock = mockClient([
      [
        { toolCalls: [read("a.ts")], text: "Let me look." },
        { input: 40, output: 5 },
      ],
      [{ text: "There is one file." }, { input: 60, output: 6 }],
    ]);

    const { events, seen } = recording();
    const run = await new ChatTestHarness().runText("demo", options(mock, events));

    expect(run.value).toBe("There is one file.");

    expect(seen).toEqual([
      "text:Let ",
      "text:me ",
      "text:look.",
      'start:read_file:{"path":"a.ts"}',
      'end:read_file:{"content":"1: x"}:false',
      "step:40",
      "text:There ",
      "text:is ",
      "text:one ",
      "text:file.",
      "step:60",
    ]);

    expect(mock.streams.count).toBe(2);
  });

  test("a run without a text listener does not stream its calls", async () => {
    const mock = mockClient([{ toolCalls: [read("a.ts")] }, { text: "done" }]);
    const seen: string[] = [];

    await new ChatTestHarness().runText("demo", options(mock, { onToolStart: (call) => seen.push(call.name) }));

    expect(seen).toEqual(["read_file"]);
    expect(mock.streams.count).toBe(0);
  });

  test("a call the budget refuses is told with the refusal as its result, and the reply call streams too", async () => {
    const mock = mockClient([{ toolCalls: [read("a.ts"), read("b.ts")] }, { text: "Out of calls." }]);
    const { events, seen } = recording();

    await new ChatTestHarness().runText("demo", options(mock, events, { maxToolCalls: 1 }));

    expect(seen).toEqual([
      'start:read_file:{"path":"a.ts"}',
      'end:read_file:{"content":"1: x"}:false',
      'start:read_file:{"path":"b.ts"}',
      'end:read_file:"not run: the tool call budget is used up; give your final answer now":true',
      "step:100",
      "text:Out ",
      "text:of ",
      "text:calls.",
    ]);
  });

  test("a listener that throws ends the run with its error", async () => {
    const broken = new Error("the screen is gone");

    const thrown = (events: HarnessEvents) =>
      new TestHarness().run(
        "request",
        options(mockClient([{ toolCalls: [read("a.ts")], text: "Looking." }, { text: '{"n":1}' }]), events),
      );

    const fail = () => {
      throw broken;
    };

    await expect(thrown({ onToolStart: fail })).rejects.toBe(broken);
    await expect(thrown({ onToolEnd: fail })).rejects.toBe(broken);
    await expect(thrown({ onStep: fail })).rejects.toBe(broken);
    await expect(thrown({ onText: fail })).rejects.toBe(broken);
  });
});
