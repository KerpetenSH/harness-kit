import { describe, expect, test } from "bun:test";
import {
  type Assignment,
  type Compaction,
  ContextGauge,
  type LlmAdapter,
  Notebook,
  SessionCompactor,
} from "../../src/index.ts";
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
    readonly compaction?: Compaction;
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
      ...(options.compaction === undefined ? {} : { compaction: options.compaction }),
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

  test("the tool call budget holds for each assignment: one that uses it up drains its notebook, and the next starts with a new budget", async () => {
    const { result, mock } = await assigned(
      [
        { toolCalls: [read("a.ts"), read("b.ts")] },
        { toolCalls: [note("a", 1)] },
        { text: "done" },
        { toolCalls: [read("c.ts"), note("b", 2)] },
        { text: "done" },
      ],
      { assignments: [{ text: "part 1" }, { text: "part 2" }], limits: { maxToolCalls: 1 } },
    );

    expect(promptText(mock.calls[1])).toContain("not run: the tool call budget is used up");
    expect(userTexts(mock.calls[3])).toEqual(["diff", "part 1", "part 2"]);
    expect(result).toMatchObject({ value: [{ n: 1 }, { n: 2 }], partialReason: "tool_call_budget", toolCalls: 2 });

    expect(result.assignments).toEqual([
      { partialReason: "tool_call_budget", keys: ["a"], toolCalls: 1, steps: 3 },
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

const SUMMARY = "## Done\nRead a.ts and big.ts.\n\n## Open\nThe caller of f.";

const TOO_LONG = () => new Error("prompt is too long: 1200 tokens > 1000 maximum");

function nonUser(call: LanguageModelV4CallOptions | undefined): unknown[] {
  return (call?.prompt ?? []).filter((message) => message.role !== "user" && message.role !== "system");
}

describe("compaction", () => {
  test("a step that would not leave the reserve free is followed by a summary, and the session goes on with the context, the open assignment and a checkpoint", async () => {
    const { result, mock, lines } = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 500, output: 10 }],
        [{ toolCalls: [read("big.ts"), note("a", 1)] }, { input: 840, output: 20 }],
        [{ text: `  ${SUMMARY}  ` }, { input: 900, output: 30 }],
        [{ toolCalls: [note("b", 2)] }, { input: 300, output: 10 }],
        [{ text: "done" }, { input: 320, output: 5 }],
      ],
      { assignments: [{ background: "the diff", text: "part 1" }], contextWindow: 1000 },
    );

    expect(new ContextGauge(1000).ceiling).toBe(850);
    expect(mock.calls.length).toBe(5);

    const summaryCall = mock.calls[2];
    const request = userTexts(summaryCall).at(-1);

    expect(summaryCall?.toolChoice).toEqual({ type: "auto" });
    expect(request).toStartWith("This session is close to the size limit of its context. ");
    expect(request).toContain(SessionCompactor.DEFAULT.instructions);
    expect(request).toEndWith("Your notebook is kept as it is, so do not repeat what is in it.");
    expect(promptText(summaryCall)).toContain("big.ts");
    expect(nonUser(summaryCall).length).toBe(4);

    const [context, background, text, checkpoint, goOn, ...rest] = userTexts(mock.calls[3]);

    expect([context, background, text, goOn, rest]).toEqual([
      "diff",
      "the diff",
      "part 1",
      "Go on from where the checkpoint ends.",
      [],
    ]);

    expect(checkpoint).toStartWith(
      `The earlier part of this session was taken out to make room. This checkpoint takes its place.\n\nYour notebook holds these notes:\na\n\nThis is the summary you wrote of the part that was taken out:\n\n${SUMMARY}\n\nThese are your last steps before that, as a text record between the two lines that begin with record-`,
    );

    expect(checkpoint).toMatch(
      /\n\n(record-[0-9a-f]{8}) begin\n\[call read_file\] \{"path":"a\.ts"\}\n\[result read_file\] \{"content":"1: x"\}\n\n\[call read_file\] \{"path":"big\.ts"\}\n\[call write_note\] .*\n\[result read_file\] .*\n\[result write_note\] .*\n\1 end$/,
    );

    expect(nonUser(mock.calls[3])).toEqual([]);

    expect(result).toMatchObject({ value: [{ n: 1 }, { n: 2 }], partialReason: undefined, steps: 4, compactions: 1 });
    expect(result.assignments).toMatchObject([{ partialReason: undefined, keys: ["a", "b"] }]);
    expect(result.totals).toMatchObject({ calls: 5, inputTokens: 2860, outputTokens: 75 });

    expect(lines.filter((line) => line.message === "session compacted").map((line) => line.fields)).toEqual([
      {
        harness: "test",
        compactions: 1,
        cause: "size",
        held_tokens: 879,
        shrink: undefined,
        summary_calls: 1,
        input_tokens: 900,
        output_tokens: 30,
      },
    ]);
  });

  test("the size of a session counts the tool results the last step has not seen, at three characters a token", async () => {
    const under = await assigned([[{ toolCalls: [read("a.ts")] }, { input: 833, output: 10 }], { text: "done" }], {
      contextWindow: 1000,
    });

    expect(under.result.compactions).toBe(0);

    const over = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 834, output: 10 }],
        { text: SUMMARY },
        [{ text: "done" }, { input: 100, output: 5 }],
      ],
      { contextWindow: 1000 },
    );

    expect(ContextGauge.CHARS_PER_TOKEN).toBe(3);
    expect(JSON.stringify({ content: "1: x" }).length).toBe(18);
    expect(over.result.compactions).toBe(1);
    expect(over.lines.find((line) => line.message === "session compacted")?.fields.held_tokens).toBe(850);
  });

  test("the reserve is 15% of the window, and at least 16 000 tokens from a window of 32 000", () => {
    expect(
      [1000, 31_999, 32_000, 64_000, 200_000, 1_000_000].map((window) => new ContextGauge(window).ceiling),
    ).toEqual([850, 27_200, 16_000, 48_000, 170_000, 850_000]);

    expect(new ContextGauge(undefined).ceiling).toBeUndefined();
    expect(new ContextGauge(undefined).full(1_000_000)).toBe(false);
  });

  test("a step that ends an assignment over the limit compacts before the next: the old assignment goes, and the checkpoint stands between the next background and its text", async () => {
    const { result, mock } = await assigned(
      [
        [{ toolCalls: [note("a", 1)] }, { input: 400, output: 10 }],
        [{ text: "done" }, { input: 850, output: 5 }],
        [{ text: "## Done\nPart 1 is reviewed." }, { input: 860, output: 10 }],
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

    const texts = userTexts(mock.calls[3]);

    expect(texts.length).toBe(4);
    expect([texts[0], texts[1], texts[3]]).toEqual(["diff", "diff 2", "part 2"]);
    expect(texts[2]).toContain("\n\n## Done\nPart 1 is reviewed.");
    expect(texts.join("\n")).not.toContain("diff 1");
    expect(result).toMatchObject({ partialReason: undefined, compactions: 1 });

    expect(result.assignments).toMatchObject([
      { partialReason: undefined, keys: ["a"] },
      { partialReason: undefined, keys: [] },
    ]);
  });

  test("an assignment that would not fit beside what the session holds is given after a compaction, not before", async () => {
    const background = "x".repeat(900);

    const fits = await assigned([[{ text: "done" }, { input: 540, output: 5 }], { text: "done" }], {
      assignments: [{ text: "part 1" }, { background, text: "part 2" }],
      contextWindow: 1000,
    });

    expect(fits.result.compactions).toBe(0);
    expect(userTexts(fits.mock.calls[1])).toEqual(["diff", "part 1", background, "part 2"]);

    const tight = await assigned(
      [
        [{ text: "done" }, { input: 545, output: 5 }],
        { text: "## Done\nPart 1." },
        [{ text: "done" }, { input: 400, output: 5 }],
      ],
      { assignments: [{ text: "part 1" }, { background, text: "part 2" }], contextWindow: 1000 },
    );

    const texts = userTexts(tight.mock.calls[2]);

    expect(tight.result.compactions).toBe(1);
    expect([texts[0], texts[1], texts[3], texts.length]).toEqual(["diff", background, "part 2", 4]);
    expect(texts[2]).toContain("## Done\nPart 1.");
    expect(texts[2]).toMatch(/\n(record-[0-9a-f]{8}) begin\n\[assistant\] done\n\1 end$/);
  });

  test("a run without assignments is compacted too, and the last assignment that ends over the limit is not", async () => {
    const { result, mock } = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        [{ text: "## Done\nRead a.ts." }, { input: 910, output: 10 }],
        [{ toolCalls: [note("a", 1)] }, { input: 100, output: 10 }],
        [{ text: "done" }, { input: 990, output: 5 }],
      ],
      { contextWindow: 1000 },
    );

    const texts = userTexts(mock.calls[2]);

    expect([texts[0], texts[2], texts.length]).toEqual(["diff", "Go on from where the checkpoint ends.", 3]);
    expect(texts[1]).toContain("Your notebook holds these notes:\nthe notebook is empty\n\n");
    expect(mock.calls.length).toBe(4);
    expect(result).toMatchObject({ value: [{ n: 1 }], partialReason: undefined, compactions: 1, assignments: [] });
  });

  test("a second compaction asks for a new summary made from the checkpoint the session holds and the work since", async () => {
    const { result, mock } = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        { text: "## Done\nRead a.ts." },
        [{ toolCalls: [read("b.ts")] }, { input: 300, output: 10 }],
        [{ toolCalls: [read("c.ts")] }, { input: 870, output: 10 }],
        { text: "## Done\nRead a.ts, b.ts and c.ts." },
        [{ text: "done" }, { input: 300, output: 5 }],
      ],
      { contextWindow: 1000 },
    );

    const again = userTexts(mock.calls[4]).at(-1);

    expect(userTexts(mock.calls[1]).at(-1)).not.toContain("an earlier compaction");
    expect(again).toStartWith("This session is close to the size limit of its context again. It holds a checkpoint ");
    expect(again).toContain("Where the two disagree, the later work counts.");
    expect(promptText(mock.calls[4])).toContain("## Done\\nRead a.ts.");

    const last = userTexts(mock.calls[5]);

    expect(last.length).toBe(3);
    expect(last[1]).toContain("## Done\nRead a.ts, b.ts and c.ts.");
    expect(last[1]).not.toContain("## Done\nRead a.ts.\n");
    expect(last[1]).toContain('[call read_file] {"path":"c.ts"}');
    expect(result.compactions).toBe(2);
  });

  test("the headings and the facts of the run's compaction are used: the request asks for the headings, and the facts stand in the checkpoint in place of the notebook's list", async () => {
    let asked = 0;

    const compaction: Compaction = {
      instructions: "## Reviewed\nThe files you are done with.\n\n## Leads\nWhat you still want to check.",
      headings: ["## Reviewed", "## Leads"],
      facts: () => {
        asked++;

        return "## Files read\n- a.ts 1-40";
      },
    };

    const { result, mock } = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        { text: "## Reviewed\na.ts\n\n## Leads\nnone" },
        [{ text: "done" }, { input: 300, output: 5 }],
      ],
      { contextWindow: 1000, compaction },
    );

    const request = userTexts(mock.calls[1]).at(-1);
    const checkpoint = userTexts(mock.calls[2])[1];

    expect(request).toContain(compaction.instructions);
    expect(request).not.toContain("## Found out");
    expect(checkpoint).toContain("\n\n## Files read\n- a.ts 1-40\n\nThis is the summary you wrote");
    expect(checkpoint).not.toContain("Your notebook holds these notes:");
    expect(asked).toBe(1);
    expect(result.compactions).toBe(1);
  });

  test("a summary without any of the headings is asked for once more, and a second one ends the run", async () => {
    const nudged = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        [{ text: "I read a.ts." }, { input: 910, output: 10 }],
        [{ text: "## Done\nRead a.ts." }, { input: 930, output: 10 }],
        [{ text: "done" }, { input: 300, output: 5 }],
      ],
      { contextWindow: 1000 },
    );

    expect(userTexts(nudged.mock.calls[1]).at(-1)).not.toContain("cannot be used");

    expect(userTexts(nudged.mock.calls[2]).at(-1)).toEndWith(
      "A summary without these headings cannot be used. Write each heading on a line of its own, exactly as it is given above.",
    );

    expect(userTexts(nudged.mock.calls[3])[1]).toContain("## Done\nRead a.ts.");
    expect(nudged.result).toMatchObject({ partialReason: undefined, compactions: 1 });
    expect(nudged.result.totals).toMatchObject({ calls: 4, inputTokens: 3040 });
    expect(nudged.lines.find((line) => line.message === "session compacted")?.fields.summary_calls).toBe(2);

    const failed = await assigned(
      [[{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }], { text: "I read a.ts." }, { text: "Done: a.ts" }],
      { contextWindow: 1000 },
    );

    expect(failed.result).toMatchObject({
      partialReason: "model_error",
      error:
        "the session could not be compacted: the model wrote a summary without the headings it was asked for, twice",
      compactions: 0,
    });
  });

  test("a session whose first request after a compaction does not leave the reserve free ends the run with an error that names the sizes", async () => {
    const { result, mock, notebook } = await assigned(
      [
        [{ toolCalls: [note("a", 1), read("a.ts")] }, { input: 850, output: 10 }],
        [{ text: "## Done\nRead a.ts." }, { input: 830, output: 10 }],
        [{ toolCalls: [read("b.ts")] }, { input: 850, output: 10 }],
      ],
      { contextWindow: 1000 },
    );

    expect(mock.calls.length).toBe(3);

    expect(result).toMatchObject({
      partialReason: "model_error",
      error:
        "the session holds 850 tokens right after a compaction, which does not leave the reserve of the context window of 1000 tokens free",
      compactions: 1,
    });

    expect(notebook.keys()).toEqual(["a"]);
  });

  test("a first step after a compaction that fits and then grows over the limit is compacted again", async () => {
    const { result } = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        { text: "## Done\nRead a.ts." },
        [{ toolCalls: [read("b.ts")] }, { input: 840, output: 10 }],
        { text: "## Done\nRead a.ts and b.ts." },
        [{ text: "done" }, { input: 300, output: 5 }],
      ],
      { contextWindow: 1000 },
    );

    expect(result).toMatchObject({ partialReason: undefined, compactions: 2 });
  });

  test("a summary call that fails, writes nothing or runs into the output limit ends the run and says that the session could not be compacted", async () => {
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

    const cut = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        { text: "", finish: "length" },
        { text: "", finish: "length" },
      ],
      { contextWindow: 1000 },
    );

    expect(cut.result).toMatchObject({
      partialReason: "model_error",
      error: "the session could not be compacted: the summary was cut off at the output limit",
    });

    const partialCut = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        { text: "## Done\nRead a", finish: "length" },
        { text: "done" },
      ],
      { contextWindow: 1000 },
    );

    expect(partialCut.result).toMatchObject({ partialReason: undefined, compactions: 1 });
    expect(userTexts(partialCut.mock.calls[2]).join("\n")).toContain("[summary cut off at output limit]");
  });

  test("if unshrunk summary calls a tool, compaction falls back to toolChoice none and succeeds", async () => {
    const { result, mock } = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        { toolCalls: [read("b.ts")] },
        { text: "## Done\nRead a." },
        { text: "done" },
      ],
      { contextWindow: 1000 },
    );

    expect(mock.calls[1]?.toolChoice).toEqual({ type: "auto" });
    expect(mock.calls[2]?.toolChoice).toEqual({ type: "none" });
    expect(result).toMatchObject({ partialReason: undefined, compactions: 1 });
  });

  test("SessionCompactor.keptChars scales with small windows and caps at KEPT_CHARS", () => {
    expect(SessionCompactor.keptChars(undefined)).toBe(30_000);
    expect(SessionCompactor.keptChars(16_000)).toBe(Math.floor(13_600 * 0.15 * 3));
    expect(SessionCompactor.keptChars(32_000)).toBe(Math.floor(16_000 * 0.15 * 3));
    expect(SessionCompactor.keptChars(64_000)).toBe(Math.floor(48_000 * 0.15 * 3));
    expect(SessionCompactor.keptChars(200_000)).toBe(30_000);
  });

  test("post-compaction session above ceiling still finishes cleanly when the step ends the run or starts a fresh assignment", async () => {
    const finished = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        { text: "## Done\nRead a." },
        [{ toolCalls: [note("a", 1)] }, { input: 900, output: 10 }],
      ],
      { assignments: [{ text: "part 1", key: "a" }], contextWindow: 1000 },
    );

    expect(finished.result).toMatchObject({ value: [{ n: 1 }], partialReason: undefined, compactions: 1 });

    const movedToFresh = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        { text: "## Done\nRead a." },
        [{ toolCalls: [note("a", 1)] }, { input: 900, output: 10 }],
        [{ toolCalls: [note("b", 2)] }, { input: 200, output: 5 }],
      ],
      {
        assignments: [
          { text: "part 1", key: "a" },
          { text: "part 2", key: "b", fresh: true },
        ],
        contextWindow: 1000,
      },
    );

    expect(movedToFresh.result).toMatchObject({
      value: [{ n: 1 }, { n: 2 }],
      partialReason: undefined,
      compactions: 1,
    });
  });

  test("ContextGauge clears unseen tool output on missing counts and ignores zero/zero usage", () => {
    const gauge = new ContextGauge(1000);

    gauge.measure({ inputTokens: 500, outputTokens: 10, cacheReadTokens: undefined, cacheWriteTokens: undefined });
    gauge.add(900);

    expect(
      gauge.measure({
        inputTokens: undefined,
        outputTokens: undefined,
        cacheReadTokens: undefined,
        cacheWriteTokens: undefined,
      }),
    ).toBe(false);

    expect(gauge.held).toBe(510);

    gauge.add(900);

    expect(
      gauge.measure({ inputTokens: 0, outputTokens: 0, cacheReadTokens: undefined, cacheWriteTokens: undefined }),
    ).toBe(false);

    expect(gauge.held).toBe(510);

    expect(
      gauge.measure({ inputTokens: 600, outputTokens: 20, cacheReadTokens: undefined, cacheWriteTokens: undefined }),
    ).toBe(true);

    expect(gauge.held).toBe(620);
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

  test("a session that wraps another and forwards the four methods is compacted, and the summary call is in its usage", async () => {
    const sessions: RecordingSession[] = [];

    const { result } = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        [{ text: "## Done\nRead a.ts." }, { input: 910, output: 10 }],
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

  test("a session without send, summarize, restart and recent is refused before the first model call when the run needs them", async () => {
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
      "the session of the model client none/bare has no send, summarize, restart, recent; a run with assignments or a context window needs them, and a session that wraps another must forward them";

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
      lines.filter(
        (line) => line.message === "model step without token counts, so the size of the session is not known",
      ).length,
    ).toBe(1);
  });
});

describe("a request the provider refuses as too long", () => {
  test("a refused model step is answered with a compaction whose summary request is a shortened text record, with or without a context window, and the step is made again", async () => {
    for (const contextWindow of [undefined, 100_000]) {
      const { result, mock, lines } = await assigned(
        [
          { toolCalls: [read("a.ts")] },
          { toolCalls: [read("b.ts")] },
          { error: TOO_LONG() },
          { text: "## Done\nRead a.ts and b.ts." },
          { toolCalls: [note("a", 1)] },
          { text: "done" },
        ],
        {
          assignments: [{ background: "the diff", text: "part 1" }],
          ...(contextWindow === undefined ? {} : { contextWindow }),
        },
      );

      const summaryCall = mock.calls[3];
      const texts = userTexts(summaryCall);

      expect(nonUser(summaryCall)).toEqual([]);
      expect(texts.slice(0, 2)).toEqual(["diff", "the diff"]);
      expect(texts[2]).toStartWith("The work of this session so far follows as a text record, shortened where");
      expect(texts[2]).toContain('[user] part 1\n\n[call read_file] {"path":"b.ts"}');
      expect(texts[2]).toContain("This session is close to the size limit of its context.");

      expect(userTexts(mock.calls[4]).slice(0, 3)).toEqual(["diff", "the diff", "part 1"]);
      expect(userTexts(mock.calls[4])[3]).toContain("## Done\nRead a.ts and b.ts.");
      expect(result).toMatchObject({ value: [{ n: 1 }], partialReason: undefined, compactions: 1 });

      expect(lines.find((line) => line.message === "session compacted")?.fields).toMatchObject({
        cause: "refused",
        shrink: 0.85,
      });

      expect(lines.filter((line) => line.message === "model step refused as too long").length).toBe(1);
    }
  });

  test("a second refusal right after that compaction ends the run, and one after a step that worked is answered again", async () => {
    const twice = await assigned(
      [{ toolCalls: [read("a.ts")] }, { error: TOO_LONG() }, { text: "## Done\nRead a.ts." }, { error: TOO_LONG() }],
      {},
    );

    expect(twice.result).toMatchObject({
      partialReason: "model_error",
      error: "the provider refused the session as too long again right after a compaction",
      compactions: 1,
    });

    const later = await assigned(
      [
        { error: TOO_LONG() },
        { text: "## Done\nNothing yet." },
        { toolCalls: [read("a.ts")] },
        { error: TOO_LONG() },
        { text: "## Done\nRead a.ts." },
        { text: "done" },
      ],
      {},
    );

    expect(later.result).toMatchObject({ partialReason: undefined, compactions: 2 });
  });

  test("a refused summary request is sent again shortened, one step after the other, and the run ends when the shortest is refused too", async () => {
    expect(SessionCompactor.SHRINK_STEPS).toEqual([0.85, 0.7, 0.5, 0.35]);

    const recovered = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        { error: TOO_LONG() },
        { error: TOO_LONG() },
        { text: "## Done\nRead a.ts." },
        [{ text: "done" }, { input: 300, output: 5 }],
      ],
      { contextWindow: 1000 },
    );

    expect(nonUser(recovered.mock.calls[1]).length).toBe(2);
    expect(nonUser(recovered.mock.calls[2])).toEqual([]);
    expect(nonUser(recovered.mock.calls[3])).toEqual([]);

    expect(recovered.lines.find((line) => line.message === "session compacted")?.fields).toMatchObject({
      cause: "size",
      shrink: 0.7,
      summary_calls: 3,
    });

    expect(recovered.result).toMatchObject({ partialReason: undefined, compactions: 1 });

    const lost = await assigned(
      [
        { toolCalls: [read("a".repeat(1_200))] },
        { toolCalls: [read("b".repeat(1_200))] },
        { toolCalls: [read("c".repeat(1_200))] },
        { toolCalls: [read("d".repeat(1_200))] },
        [{ toolCalls: [read("e".repeat(1_200))] }, { input: 900, output: 10 }],
        ...Array.from({ length: 5 }, () => ({ error: TOO_LONG() })),
      ],
      { contextWindow: 1000 },
    );

    expect(lost.mock.calls.length).toBe(10);
    expect(lost.result).toMatchObject({ partialReason: "model_error", compactions: 0 });
    expect(lost.result.error).toContain("the session could not be compacted: ");
    expect(lost.result.error).toContain("prompt is too long");

    const unshrinkable = await assigned(
      [
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        ...Array.from({ length: 5 }, () => ({ error: TOO_LONG() })),
      ],
      { contextWindow: 1000 },
    );

    expect(unshrinkable.mock.calls.length).toBe(4);
    expect(unshrinkable.result).toMatchObject({ partialReason: "model_error", compactions: 0 });
  });

  test("recovered context_overflow does not pollute unknownCounts or warn about missing counts", async () => {
    const { result, lines } = await assigned(
      [
        { toolCalls: [read("a.ts")] },
        { error: TOO_LONG() },
        [{ text: "## Done\nRead a.ts." }, { input: 200, output: 20 }],
        [{ text: "done" }, { input: 220, output: 10 }],
      ],
      {},
    );

    expect(result).toMatchObject({ partialReason: undefined, compactions: 1 });
    expect(result.totals.unknownCounts).toBe(0);
    expect(lines.some((line) => line.message === "model step without token counts")).toBe(false);
  });

  test("an answered or compactDue step stops without burning a tool_call_budget grace step, while unfinished cut still gets one after compaction", async () => {
    const answered = await assigned(
      [
        [{ toolCalls: [read("a.ts"), read("b.ts"), note("a", 1)] }, { input: 900, output: 10 }],
        { text: "## Done\nRead a." },
      ],
      { assignments: [{ text: "part 1", key: "a" }], contextWindow: 1000, limits: { maxToolCalls: 1 } },
    );

    expect(answered.result).toMatchObject({ value: [{ n: 1 }], partialReason: "tool_call_budget", compactions: 0 });
    expect(answered.mock.calls.length).toBe(1);

    const cutCompact = await assigned(
      [
        [{ toolCalls: [read("a.ts"), read("b.ts")] }, { input: 900, output: 10 }],
        { text: "## Done\nRead a." },
        { toolCalls: [note("a", 1)] },
      ],
      { assignments: [{ text: "part 1", key: "a" }], contextWindow: 1000, limits: { maxToolCalls: 1 } },
    );

    expect(cutCompact.result).toMatchObject({ value: [{ n: 1 }], partialReason: "tool_call_budget", compactions: 1 });
    expect(cutCompact.mock.calls.length).toBe(3);
  });

  test("when an assignment declares a key, writing a different key is refused while list_notes stays allowed", async () => {
    const { result, mock } = await assigned(
      [{ toolCalls: [note("verdict", 1), { name: Notebook.LIST, input: {} }] }, { toolCalls: [note("finding-1", 1)] }],
      { assignments: [{ text: "label this", key: "finding-1", fresh: true }] },
    );

    expect(result.value).toEqual([{ n: 1 }]);
    expect(promptText(mock.calls[1])).toContain('must use the key \\"finding-1\\"');
  });
});

describe("fresh assignments", () => {
  test("a fresh assignment starts from the start of the session: the work before it is dropped without a summary, and its background stays", async () => {
    const { result, mock, notebook } = await assigned(
      [
        { toolCalls: [read("a.ts")] },
        { toolCalls: [note("finding-1", 1)] },
        { toolCalls: [read("b.ts"), note("finding-2", 2)] },
        { toolCalls: [note("finding-3", 3)] },
      ],
      {
        assignments: [
          { background: "the diff", text: "finding 1", key: "finding-1", fresh: true },
          { background: "the diff", text: "finding 2", key: "finding-2", fresh: true },
          { background: "another diff", text: "finding 3", key: "finding-3", fresh: true },
        ],
        contextWindow: 1000,
      },
    );

    expect(mock.calls.length).toBe(4);
    expect(userTexts(mock.calls[1])).toEqual(["diff", "the diff", "finding 1"]);
    expect(nonUser(mock.calls[1]).length).toBe(2);
    expect(userTexts(mock.calls[2])).toEqual(["diff", "the diff", "finding 2"]);
    expect(nonUser(mock.calls[2])).toEqual([]);
    expect(userTexts(mock.calls[3])).toEqual(["diff", "another diff", "finding 3"]);
    expect(nonUser(mock.calls[3])).toEqual([]);
    expect(notebook.keys()).toEqual(["finding-1", "finding-2", "finding-3"]);
    expect(result).toMatchObject({ partialReason: undefined, compactions: 0 });

    expect(result.assignments.map((assignment) => assignment.keys)).toEqual([
      ["finding-1"],
      ["finding-2"],
      ["finding-3"],
    ]);
  });

  test("a fresh assignment needs no compaction even when the step before it filled the session, and one that fills the session by itself is compacted", async () => {
    const { result, mock } = await assigned(
      [
        [{ toolCalls: [note("finding-1", 1)] }, { input: 900, output: 10 }],
        [{ toolCalls: [read("a.ts")] }, { input: 900, output: 10 }],
        { text: "## Done\nRead a.ts for finding 2." },
        [{ toolCalls: [note("finding-2", 2)] }, { input: 300, output: 10 }],
      ],
      {
        assignments: [
          { background: "the diff", text: "finding 1", key: "finding-1" },
          { background: "the diff", text: "finding 2", key: "finding-2", fresh: true },
        ],
        contextWindow: 1000,
      },
    );

    expect(userTexts(mock.calls[1])).toEqual(["diff", "the diff", "finding 2"]);
    expect(userTexts(mock.calls[3]).slice(0, 3)).toEqual(["diff", "the diff", "finding 2"]);
    expect(userTexts(mock.calls[2]).at(-1)).toStartWith("This session is close to the size limit of its context. ");
    expect(result).toMatchObject({ partialReason: undefined, compactions: 1 });
  });
});
