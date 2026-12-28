import { describe, expect, test } from "bun:test";
import { type Assignment, type HarnessEvents, Notebook } from "../../src/index.ts";
import { capturingLogger, limits, log, mockClient, noRun } from "../harness-kit-utils.ts";
import { addInput } from "../schemas/fake-schema.ts";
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

describe("the assignments of a run", () => {
  const note = (key: string) => ({ name: "write_note", input: { key, value: { n: 1 } } });

  const script = [
    { toolCalls: [read("a.ts"), note("one")] },
    { toolCalls: [read("b.ts")] },
    { toolCalls: [note("two")] },
  ];

  const assignments: readonly Assignment[] = [
    { text: "first", key: "one", log: { finding: 1 } },
    { text: "second", key: "two", log: { finding: 2 }, fresh: true },
  ];

  const work = (events: HarnessEvents, mock = mockClient(script)) =>
    new TestHarness().runWithNotes(
      "request",
      { ...options(mock, events), assignments },
      new Notebook({ entry: addInput, holds: "one number" }),
    );

  test("each is told once when it opens, before the steps and tool calls that belong to it", async () => {
    const seen: string[] = [];

    await work({
      onAssignment: (assignment, index) => seen.push(`open:${index}:${assignment.log?.finding}`),
      onToolStart: (call) => seen.push(call.name),
      onStep: () => seen.push("step"),
    });

    expect(seen).toEqual([
      "open:0:1",
      "read_file",
      "write_note",
      "step",
      "open:1:2",
      "read_file",
      "step",
      "write_note",
      "step",
    ]);
  });

  test("a listener that throws ends the run before another model call is made", async () => {
    const broken = new Error("the screen is gone");
    const mock = mockClient(script);

    const failing = work(
      {
        onAssignment: (_assignment, index) => {
          if (index === 1) throw broken;
        },
      },
      mock,
    );

    await expect(failing).rejects.toBe(broken);

    expect(mock.calls.length).toBe(1);
  });

  test("a run without assignments tells none", async () => {
    const seen: number[] = [];
    const events: HarnessEvents = { onAssignment: (_assignment, index) => seen.push(index) };

    await new ChatTestHarness().runText("demo", options(mockClient([{ text: "done" }]), events));

    expect(seen).toEqual([]);
  });
});

describe("several listeners of a run", () => {
  test("each is told every event, in the order of the list", async () => {
    const mock = mockClient([{ toolCalls: [read("a.ts")], text: "Look." }, { text: "done" }]);
    const seen: string[] = [];

    const named = (name: string): HarnessEvents => ({
      onText: (delta) => seen.push(`${name} text:${delta}`),
      onToolStart: (call) => seen.push(`${name} start:${call.name}`),
      onToolEnd: (call) => seen.push(`${name} end:${call.name}`),
      onStep: () => seen.push(`${name} step`),
    });

    await new ChatTestHarness().runText("demo", {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log,
      events: [named("display"), named("audit"), { onStep: () => seen.push("counter step") }],
    });

    expect(seen).toEqual([
      "display text:Look.",
      "audit text:Look.",
      "display start:read_file",
      "audit start:read_file",
      "display end:read_file",
      "audit end:read_file",
      "display step",
      "audit step",
      "counter step",
      "display text:done",
      "audit text:done",
      "display step",
      "audit step",
      "counter step",
    ]);
  });

  test("an isolated listener that throws is named in a warning and dropped, and the run and the others go on", async () => {
    const mock = mockClient([{ toolCalls: [read("a.ts"), read("b.ts")] }, { text: "done" }]);
    const captured = capturingLogger();
    const seen: string[] = [];

    const broken: HarnessEvents = {
      name: "audit",
      isolate: true,
      onToolStart: (call) => {
        seen.push(`audit start:${JSON.stringify(call.input)}`);

        throw new Error("the audit file is gone");
      },
      onToolEnd: () => seen.push("audit end"),
    };

    const run = await new ChatTestHarness().runText("demo", {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log: captured.log,
      events: [broken, { onToolStart: (call) => seen.push(`display start:${JSON.stringify(call.input)}`) }],
    });

    expect(run).toMatchObject({ value: "done", partialReason: undefined, toolCalls: 2 });

    expect(seen).toEqual([
      'audit start:{"path":"a.ts"}',
      'display start:{"path":"a.ts"}',
      'display start:{"path":"b.ts"}',
    ]);

    expect(captured.lines.filter((line) => line.level === "warn")).toEqual([
      {
        level: "warn",
        message: "event listener dropped",
        fields: { harness: "chat", listener: "audit", event: "onToolStart", error: "the audit file is gone" },
      },
    ]);
  });

  test("a listener that is not isolated still ends the run with its error, in a list too", async () => {
    const mock = mockClient([{ toolCalls: [read("a.ts")] }, { text: "done" }]);

    const run = new ChatTestHarness().runText("demo", {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log,
      events: [
        { isolate: true, onToolStart: () => undefined },
        {
          onToolStart: () => {
            throw new Error("the display broke");
          },
        },
      ],
    });

    await expect(run).rejects.toThrow("the display broke");
  });

  test("a promise that rejects is a throw: an isolated listener is dropped, another ends the run at the next event", async () => {
    const mock = mockClient([{ toolCalls: [read("a.ts"), read("b.ts")] }, { text: "done" }]);
    const captured = capturingLogger();
    const seen: string[] = [];

    const audit: HarnessEvents = {
      name: "audit",
      isolate: true,
      onToolStart: async (call) => {
        seen.push(`audit start:${JSON.stringify(call.input)}`);

        throw Object.create(null);
      },
    };

    const run = await new ChatTestHarness().runText("demo", {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log: captured.log,
      events: [audit, audit],
    });

    expect(run).toMatchObject({ value: "done", toolCalls: 2 });
    expect(seen).toEqual(['audit start:{"path":"a.ts"}', 'audit start:{"path":"a.ts"}']);

    expect(captured.lines.filter((line) => line.level === "warn").map((line) => line.fields)).toEqual([
      { harness: "chat", listener: "audit", event: "onToolStart", error: "an error that cannot be shown as text" },
    ]);

    const again = mockClient([{ toolCalls: [read("a.ts")] }, { text: "done" }]);

    const failing = new ChatTestHarness().runText("demo", {
      llm: again.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log,
      events: {
        onToolStart: async () => {
          throw new Error("the display broke later");
        },
      },
    });

    await expect(failing).rejects.toThrow("the display broke later");
  });
});
