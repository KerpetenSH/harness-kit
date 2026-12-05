import { describe, expect, test } from "bun:test";
import { type Assignment, HarnessBase, type LlmAdapter, Notebook } from "../../src/index.ts";
import { capturingLogger, limits, mockClient, noRun, promptText } from "../harness-kit-utils.ts";
import { addInput } from "../schemas/fake-schema.ts";
import type { LanguageModelV4CallOptions } from "../types/mock.ts";
import { RecordingSession } from "./RecordingSession.ts";
import { TestHarness } from "./TestHarness.ts";

const read = (path: string) => ({ name: "read_file", input: { path } });
const note = (key: string, n: number) => ({ name: "write_note", input: { key, value: { n } } });

function userTexts(call: LanguageModelV4CallOptions | undefined): string[] {
  const texts: string[] = [];

  for (const message of call?.prompt ?? []) {
    if (message.role !== "user") continue;

    for (const part of message.content) if (part.type === "text") texts.push(part.text);
  }

  return texts;
}

async function assigned(
  script: Parameters<typeof mockClient>[0],
  options: {
    readonly assignments?: readonly Assignment[];
    readonly contextWindow?: number;
    readonly limits?: Parameters<typeof limits>[0];
    readonly wrap?: (llm: LlmAdapter) => LlmAdapter;
    readonly capacity?: number;
  } = {},
) {
  const mock = mockClient(script);
  const captured = capturingLogger();

  const notebook = new Notebook({
    entry: addInput,
    holds: "one number",
    ...(options.capacity === undefined ? {} : { capacity: options.capacity }),
  });

  const result = await new TestHarness().runWithNotes(
    "request",
    {
      llm: options.wrap === undefined ? mock.client : options.wrap(mock.client),
      run: noRun(),
      limits: limits(options.limits),
      now: () => 0,
      log: captured.log,
      ...(options.assignments === undefined ? {} : { assignments: options.assignments }),
      ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
    },
    notebook,
  );

  return { result, notebook, mock, lines: captured.lines };
}

describe("assignments", () => {
  test("the first assignment is sent with the context and each later one when the model ended the one before", async () => {
    const { result, mock } = await assigned(
      [
        { toolCalls: [note("a", 1)] },
        { text: "done" },
        { toolCalls: [read("b.ts"), note("b", 2)] },
        { toolCalls: [note("c", 3)] },
        { text: "done" },
        { text: "done" },
      ],
      { assignments: [{ text: "part 1" }, { text: "part 2" }, { text: "part 3" }] },
    );

    expect(userTexts(mock.calls[0])).toEqual(["diff", "part 1"]);
    expect(userTexts(mock.calls[1])).toEqual(["diff", "part 1"]);
    expect(userTexts(mock.calls[2])).toEqual(["diff", "part 1", "part 2"]);
    expect(userTexts(mock.calls[5])).toEqual(["diff", "part 1", "part 2", "part 3"]);
    expect(mock.calls.length).toBe(6);

    expect(result).toMatchObject({
      value: [{ n: 1 }, { n: 2 }, { n: 3 }],
      partialReason: undefined,
      steps: 6,
      toolCalls: 1,
      compactions: 0,
    });

    expect(result.assignments).toEqual([
      { partialReason: undefined, keys: ["a"], toolCalls: 0, steps: 2 },
      { partialReason: undefined, keys: ["b", "c"], toolCalls: 1, steps: 3 },
      { partialReason: undefined, keys: [], toolCalls: 0, steps: 1 },
    ]);
  });

  test("a note belongs to the assignment it was last written in, and a removed note to none", async () => {
    const { result } = await assigned(
      [
        { toolCalls: [note("a", 1), note("gone", 9)] },
        { text: "done" },
        { toolCalls: [note("a", 2), { name: "remove_note", input: { key: "gone" } }] },
        { text: "done" },
      ],
      { assignments: [{ text: "part 1" }, { text: "part 2" }] },
    );

    expect(result.value).toEqual([{ n: 2 }]);

    expect(result.assignments).toMatchObject([
      { partialReason: undefined, keys: [] },
      { partialReason: undefined, keys: ["a"] },
    ]);
  });

  test("a background is sent before the first assignment that names it and not again while the next ones name the same", async () => {
    const { mock } = await assigned([{ text: "done" }, { text: "done" }, { text: "done" }], {
      assignments: [
        { background: "diff of group 1", text: "finding 1" },
        { background: "diff of group 1", text: "finding 2" },
        { background: "diff of group 2", text: "finding 3" },
      ],
    });

    expect(userTexts(mock.calls[2])).toEqual([
      "diff",
      "diff of group 1",
      "finding 1",
      "finding 2",
      "diff of group 2",
      "finding 3",
    ]);
  });

  test("an assignment with a key ends as soon as the notebook holds a note under it, without a closing reply", async () => {
    const { result, mock } = await assigned(
      [{ toolCalls: [read("a.ts")] }, { toolCalls: [note("f1", 1)] }, { toolCalls: [note("f2", 2)] }],
      {
        assignments: [
          { text: "finding 1", key: "f1" },
          { text: "finding 2", key: "f2" },
        ],
      },
    );

    expect(mock.calls.length).toBe(3);
    expect(userTexts(mock.calls[2])).toEqual(["diff", "finding 1", "finding 2"]);
    expect(result).toMatchObject({ value: [{ n: 1 }, { n: 2 }], partialReason: undefined, steps: 3 });

    expect(result.assignments).toMatchObject([
      { partialReason: undefined, keys: ["f1"] },
      { partialReason: undefined, keys: ["f2"] },
    ]);
  });

  test("a note under the key of another assignment is refused, with the key of the open one in the error", async () => {
    const remove = (key: string) => ({ name: "remove_note", input: { key } });

    const { result, notebook, mock } = await assigned(
      [
        { toolCalls: [note("second", 9)] },
        { toolCalls: [note("first", 1)] },
        { toolCalls: [note("first", 7), remove("first")] },
        { toolCalls: [note("second", 2)] },
      ],
      {
        assignments: [
          { text: "one", key: "first" },
          { text: "two", key: "second" },
        ],
      },
    );

    expect(mock.calls.length).toBe(4);
    expect(notebook.get("first")).toEqual({ n: 1 });
    expect(notebook.get("second")).toEqual({ n: 2 });
    expect(result.assignments.map((given) => given.keys)).toEqual([["first"], ["second"]]);

    expect(promptText(mock.calls[1])).toContain(
      'the key \\"second\\" belongs to other work, so a note under it cannot be written or removed now; the note of the work you are on has the key \\"first\\"',
    );

    expect(promptText(mock.calls[3])).toContain('the key \\"first\\" belongs to other work');
  });

  test("the tool call budget holds for each assignment: one that uses it up is cut, and the next starts with a new one", async () => {
    const { result, mock } = await assigned(
      [
        { toolCalls: [read("a.ts"), read("b.ts")] },
        { toolCalls: [note("a", 1)] },
        { toolCalls: [read("c.ts"), note("b", 2)] },
        { text: "done" },
      ],
      { assignments: [{ text: "part 1" }, { text: "part 2" }], limits: { maxToolCalls: 1 } },
    );

    expect(promptText(mock.calls[1])).toContain("not run: the tool call budget is used up");
    expect(userTexts(mock.calls[2])).toEqual(["diff", "part 1", "part 2"]);
    expect(result).toMatchObject({ value: [{ n: 1 }, { n: 2 }], partialReason: "tool_call_budget", toolCalls: 2 });

    expect(result.assignments).toEqual([
      { partialReason: "tool_call_budget", keys: ["a"], toolCalls: 1, steps: 2 },
      { partialReason: undefined, keys: ["b"], toolCalls: 1, steps: 2 },
    ]);
  });

  test("every log line written while an assignment is open carries the log fields of that assignment", async () => {
    const { lines } = await assigned(
      [
        { toolCalls: [read("a.ts")] },
        { text: "done" },
        { toolCalls: [read("b.ts")] },
        { text: "done" },
        { text: "done" },
      ],
      {
        assignments: [
          { text: "part 1", log: { part: "1/3" } },
          { text: "part 2" },
          { text: "part 3", log: { part: "3/3" } },
        ],
      },
    );

    expect(lines.filter((line) => line.message === "tool call").map((line) => line.fields.part)).toEqual([
      "1/3",
      undefined,
    ]);

    expect(lines.filter((line) => line.message === "model step").map((line) => line.fields.part)).toEqual([
      "1/3",
      "1/3",
      undefined,
      undefined,
      "3/3",
    ]);

    expect(lines.find((line) => line.message === "notebook read")?.fields.part).toBeUndefined();
  });

  test("a run that stops early says so with the log fields of the assignment it stopped in", async () => {
    const { lines } = await assigned([{ text: "done" }, { error: new Error("the model is down") }], {
      assignments: [
        { text: "part 1", log: { part: "1/2" } },
        { text: "part 2", log: { part: "2/2" } },
      ],
    });

    expect(lines.find((line) => line.message === "agent stopped early")?.fields.part).toBe("2/2");
    expect(lines.find((line) => line.message === "notebook read")?.fields.part).toBeUndefined();
  });

  test("a model step that fails ends the run: the open assignment carries the reason and the later ones are not given", async () => {
    const { result, mock } = await assigned(
      [{ toolCalls: [note("a", 1)] }, { text: "done" }, { error: new Error("the model is down") }],
      { assignments: [{ text: "part 1" }, { text: "part 2" }, { text: "part 3" }] },
    );

    expect(mock.calls.length).toBe(3);
    expect(result).toMatchObject({ value: [{ n: 1 }], partialReason: "model_error" });

    expect(result.assignments).toMatchObject([
      { partialReason: undefined, keys: ["a"] },
      { partialReason: "model_error", keys: [] },
    ]);
  });

  test("a notebook that is full ends the run inside an assignment", async () => {
    const { result, mock } = await assigned([{ toolCalls: [note("a", 1)] }], {
      assignments: [{ text: "part 1" }, { text: "part 2" }],
      capacity: 1,
    });

    expect(mock.calls.length).toBe(1);
    expect(result.assignments).toMatchObject([{ partialReason: undefined, keys: ["a"] }]);
  });

  test("a run without a notebook refuses assignments before any model call", async () => {
    const mock = mockClient([]);

    const run = new TestHarness().run("request", {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log: capturingLogger().log,
      assignments: [{ text: "part 1" }],
    });

    await expect(run).rejects.toThrow(
      "the harness test got assignments in a run without a notebook; give them to runWithNotes",
    );

    expect(mock.calls.length).toBe(0);
  });
});

describe("compaction", () => {
  test("a step that reaches 80% of the context window is followed by a summary, and the session goes on with the context, the open assignment and the summary", async () => {
    const { result, mock, lines } = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 500, output: 10 }],
        [{ toolCalls: [read("big.ts"), note("a", 1)] }, { input: 780, output: 20 }],
        [{ text: "  Read a.ts and big.ts. Open: the caller of f.  " }, { input: 900, output: 30 }],
        [{ toolCalls: [note("b", 2)] }, { input: 300, output: 10 }],
        [{ text: "done" }, { input: 320, output: 5 }],
      ],
      { assignments: [{ background: "the diff", text: "part 1" }], contextWindow: 1000 },
    );

    expect(HarnessBase.COMPACT_AT).toBe(0.8);
    expect(mock.calls.length).toBe(5);

    const summaryCall = mock.calls[2];

    expect(summaryCall?.toolChoice).toEqual({ type: "none" });
    expect(userTexts(summaryCall).at(-1)).toContain("This session is close to the size limit of its context.");
    expect(userTexts(summaryCall).at(-1)).toContain("Your notebook is kept as it is");
    expect(promptText(summaryCall)).toContain("big.ts");

    expect(userTexts(mock.calls[3])).toEqual([
      "diff",
      "the diff",
      "part 1",
      "The earlier part of this session was taken out to make room. This is the summary you wrote of it:\n\nRead a.ts and big.ts. Open: the caller of f.",
      "Go on from where the summary ends.",
    ]);

    expect(mock.calls[3]?.prompt.filter((message) => message.role !== "user" && message.role !== "system")).toEqual([]);

    expect(result).toMatchObject({ value: [{ n: 1 }, { n: 2 }], partialReason: undefined, steps: 4, compactions: 1 });
    expect(result.assignments).toMatchObject([{ partialReason: undefined, keys: ["a", "b"] }]);
    expect(result.totals).toMatchObject({ calls: 5, inputTokens: 2800, outputTokens: 75 });

    expect(lines.filter((line) => line.message === "session compacted").map((line) => line.fields)).toEqual([
      { harness: "test", compactions: 1, input_tokens: 900, output_tokens: 30 },
    ]);
  });

  test("a step that ends an assignment over the limit compacts before the next: the old assignment goes, the summary and the next one stay", async () => {
    const { result, mock } = await assigned(
      [
        [{ toolCalls: [note("a", 1)] }, { input: 400, output: 10 }],
        [{ text: "done" }, { input: 850, output: 5 }],
        [{ text: "Part 1 is reviewed." }, { input: 860, output: 10 }],
        [{ text: "done" }, { input: 200, output: 5 }],
      ],
      {
        assignments: [
          { background: "diff 1", text: "part 1" },
          { background: "diff 2", text: "part 2" },
        ],
        contextWindow: 1000,
      },
    );

    expect(userTexts(mock.calls[3])).toEqual([
      "diff",
      "The earlier part of this session was taken out to make room. This is the summary you wrote of it:\n\nPart 1 is reviewed.",
      "diff 2",
      "part 2",
    ]);

    expect(result).toMatchObject({ partialReason: undefined, compactions: 1 });

    expect(result.assignments).toMatchObject([
      { partialReason: undefined, keys: ["a"] },
      { partialReason: undefined, keys: [] },
    ]);
  });

  test("a run without assignments is compacted too, and the last assignment that ends over the limit is not", async () => {
    const { result, mock } = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        [{ text: "Read a.ts." }, { input: 910, output: 10 }],
        [{ toolCalls: [note("a", 1)] }, { input: 100, output: 10 }],
        [{ text: "done" }, { input: 990, output: 5 }],
      ],
      { contextWindow: 1000 },
    );

    expect(userTexts(mock.calls[2])).toEqual([
      "diff",
      "The earlier part of this session was taken out to make room. This is the summary you wrote of it:\n\nRead a.ts.",
      "Go on from where the summary ends.",
    ]);

    expect(mock.calls.length).toBe(4);
    expect(result).toMatchObject({ value: [{ n: 1 }], partialReason: undefined, compactions: 1, assignments: [] });
  });

  test("a session that is over the limit right after a compaction ends the run with an error that names the sizes", async () => {
    const { result, mock, notebook } = await assigned(
      [
        [{ toolCalls: [note("a", 1), read("a.ts")] }, { input: 820, output: 10 }],
        [{ text: "Read a.ts." }, { input: 830, output: 10 }],
        [{ toolCalls: [read("b.ts")] }, { input: 805, output: 10 }],
      ],
      { contextWindow: 1000 },
    );

    expect(mock.calls.length).toBe(3);

    expect(result).toMatchObject({
      partialReason: "model_error",
      error:
        "the session holds 815 tokens right after a compaction, which is over 80% of the context window of 1000 tokens",
      compactions: 1,
    });

    expect(notebook.keys()).toEqual(["a"]);
  });

  test("a summary call that fails or writes nothing ends the run and says that the session could not be compacted", async () => {
    const failed = await assigned(
      [[{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }], { error: new Error("overloaded") }],
      { contextWindow: 1000 },
    );

    expect(failed.result).toMatchObject({ partialReason: "model_error", compactions: 0 });
    expect(failed.result.error).toContain("the session could not be compacted: ");
    expect(failed.result.error).toContain("overloaded");

    const empty = await assigned([[{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }], { text: "  " }], {
      contextWindow: 1000,
    });

    expect(empty.result).toMatchObject({
      partialReason: "model_error",
      error: "the session could not be compacted: the model wrote no summary",
    });

    expect(empty.lines.filter((line) => line.message === "compaction failed").length).toBe(1);
  });

  test("a session under the limit is never compacted, and a context window that is no positive whole number is refused", async () => {
    const { result, mock } = await assigned(
      [[{ toolCalls: [read("a.ts")] }, { input: 780, output: 19 }], { text: "done" }],
      { contextWindow: 1000 },
    );

    expect(mock.calls.length).toBe(2);
    expect(result.compactions).toBe(0);

    for (const contextWindow of [0, -1, 1.5, Number.NaN]) {
      await expect(assigned([], { contextWindow })).rejects.toThrow(
        "the context window of the harness test must be a positive whole number of tokens",
      );
    }
  });

  test("a session that wraps another and forwards the three methods is compacted, and the summary call is in its usage", async () => {
    const sessions: RecordingSession[] = [];

    const { result } = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        [{ text: "Read a.ts." }, { input: 910, output: 10 }],
        [{ text: "done" }, { input: 100, output: 5 }],
      ],
      {
        contextWindow: 1000,
        wrap: (llm) => ({
          provider: llm.provider,
          model: llm.model,
          start: (input) => {
            const session = new RecordingSession(llm.start(input));

            sessions.push(session);

            return session;
          },
        }),
      },
    );

    expect(result.compactions).toBe(1);
    expect(sessions[0]?.usage).toEqual([...result.usage]);
  });

  test("a session without send, summarize and restart is refused before the first model call when the run needs them", async () => {
    let started = 0;

    const bare: LlmAdapter = {
      provider: "none",
      model: "bare",
      start: () => ({
        runTools: async () => {
          started++;

          return { ok: true, steps: 1 };
        },
        closingAnswer: async () => undefined,
        finalize: async () => ({ ok: false, kind: "model_error", error: "no final call", usage: [] }),
      }),
    };

    const options = { llm: bare, run: noRun(), limits: limits(), now: () => 0, log: capturingLogger().log };
    const notebook = () => new Notebook({ entry: addInput, holds: "one number" });

    const message =
      "the session of the model client none/bare has no send, summarize, restart; a run with assignments or a context window needs them, and a session that wraps another must forward them";

    await expect(
      new TestHarness().runWithNotes("request", { ...options, assignments: [{ text: "part 1" }] }, notebook()),
    ).rejects.toThrow(message);

    await expect(
      new TestHarness().runWithNotes("request", { ...options, contextWindow: 1000 }, notebook()),
    ).rejects.toThrow(message);

    expect(started).toBe(0);

    await new TestHarness().runWithNotes("request", options, notebook());

    expect(started).toBe(1);
  });

  test("a model step without token counts is warned about once, and the session is not compacted", async () => {
    const { result, lines } = await assigned(
      [[{ toolCalls: [read("a.ts")] }, {}], [{ toolCalls: [read("b.ts")] }, {}], { text: "done" }],
      { contextWindow: 1000 },
    );

    expect(result.compactions).toBe(0);

    expect(
      lines.filter((line) => line.message === "model step without token counts, so the session cannot be compacted")
        .length,
    ).toBe(1);
  });
});
