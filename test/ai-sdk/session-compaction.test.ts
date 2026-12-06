import { describe, expect, test } from "bun:test";
import { APICallError, type ModelMessage, RetryError } from "ai";
import { z } from "zod";
import { AiSdkAdapter, type CacheMarker, isContextOverflow, SessionTranscript } from "../../src/ai-sdk/index.ts";
import type { LlmToolCall, ToolPhaseHooks } from "../../src/index.ts";
import { scriptedModel } from "../harness-kit-utils.ts";
import type { LanguageModelV4CallOptions } from "../types/mock.ts";

const READ = { name: "read_file", description: "read a file", input: z.object({ path: z.string() }), uses: [] };

const MARKER: CacheMarker = { anthropic: { cacheControl: { type: "ephemeral" } } };

const INPUT = { instructions: "find bugs", context: "the context", tools: [READ] };

const signal = () => new AbortController().signal;

const read = (path: string) => ({ toolCalls: [{ name: "read_file", input: { path } }] });

function session(script: Parameters<typeof scriptedModel>[0], answer: (call: LlmToolCall) => unknown = () => "1: x") {
  const scripted = scriptedModel(script);

  const client = new AiSdkAdapter({
    model: scripted.model,
    provider: "anthropic",
    modelId: "m",
    cache: MARKER,
    maxRetries: 0,
  });

  const hooks: ToolPhaseHooks = {
    runTool: async (call) => ({ ...call, output: answer(call), isError: false }),
    onRefusedCall: () => {},
    onCutOffCall: () => {},
    shouldStop: () => false,
    onUsage: () => {},
  };

  return { ...scripted, hooks, session: client.start(INPUT) };
}

function marked(call: LanguageModelV4CallOptions | undefined): boolean[] {
  return (call?.prompt ?? []).flatMap((message) => {
    if (message.role === "user") {
      return message.content
        .filter((part) => part.type === "text")
        .map((part) => JSON.stringify(part).includes('"cacheControl":{"type":"ephemeral"}'));
    }

    return [JSON.stringify(message).includes('"cacheControl":{"type":"ephemeral"}')];
  });
}

function userTexts(call: LanguageModelV4CallOptions | undefined): string[] {
  return (call?.prompt ?? []).flatMap((message) =>
    message.role === "user" ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])) : [],
  );
}

function apiError(message: string, statusCode: number, responseBody?: string): APICallError {
  return new APICallError({
    message,
    url: "https://api.example.com/v1/messages",
    requestBodyValues: {},
    statusCode,
    ...(responseBody === undefined ? {} : { responseBody }),
  });
}

describe("the stable start of a session", () => {
  test("stable messages sent right after the context get a cache mark at their end, beside the context and the newest message", async () => {
    const { session: s, calls, hooks } = session([read("a"), read("b"), { text: "done" }]);

    s.send?.("the diff", true);
    s.send?.("part 1");
    await s.runTools(hooks, signal());

    expect(calls[0]?.prompt.map((message) => message.role)).toEqual(["system", "user"]);
    expect(marked(calls[0])).toEqual([true, true, true, true]);
    expect(marked(calls[1])).toEqual([true, true, true, false, false, true]);
    expect(marked(calls[2])).toEqual([true, true, true, false, false, false, false, true]);
  });

  test("a stable message that follows other work is no part of the stable start", async () => {
    const { session: s, calls, hooks } = session([{ text: "done" }, { text: "done" }]);

    s.send?.("part 1");
    await s.runTools(hooks, signal());
    s.send?.("diff 2", true);
    s.send?.("part 2");
    await s.runTools(hooks, signal());

    expect(calls[1]?.prompt.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(marked(calls[1])).toEqual([true, true, false, false, false, true]);
  });

  test("a restart keeps the context, and the stable messages it begins with are the new stable start", async () => {
    const { session: s, calls, hooks } = session([read("a"), { text: "done" }, { text: "done" }, { text: "summary" }]);

    s.send?.("diff 1", true);
    await s.runTools(hooks, signal());

    s.restart?.([{ text: "diff 2", stable: true }, { text: "checkpoint" }, { text: "part 2", stable: true }]);
    await s.runTools(hooks, signal());

    expect(userTexts(calls[2])).toEqual(["the context", "diff 2", "checkpoint", "part 2"]);
    expect(calls[2]?.prompt.map((message) => message.role)).toEqual(["system", "user"]);
    expect(marked(calls[2])).toEqual([true, true, true, false, true]);

    await s.summarize?.("write a summary", signal());

    expect(marked(calls[3])).toEqual([true, true, true, false, true, false, false]);
    expect(calls[3]?.toolChoice).toEqual({ type: "auto" });
  });
});

describe("a summary request", () => {
  test("a shortened request keeps the stable start as it is, sends the rest as one unmarked text record, and disables tools", async () => {
    const big = "y".repeat(9_000);

    const {
      session: s,
      calls,
      hooks,
    } = session([read("a"), read("b"), { text: "done" }, { text: "summary" }], () => big);

    s.send?.("the diff", true);
    s.send?.("part 1");
    await s.runTools(hooks, signal());

    const outcome = await s.summarize?.("write a summary", signal(), { shrink: 0.5 });
    const texts = userTexts(calls[3]);

    expect(outcome).toMatchObject({ ok: true, summary: "summary" });
    expect(calls[3]?.toolChoice).toEqual({ type: "none" });
    expect(calls[3]?.prompt.map((message) => message.role)).toEqual(["system", "user"]);
    expect(texts.slice(0, 2)).toEqual(["the context", "the diff"]);
    expect(marked(calls[3])).toEqual([true, true, true, false]);

    expect(texts[2]).toStartWith(
      "The work of this session so far follows as a text record, shortened where it was too long.",
    );

    expect(texts[2]).toEndWith("\n\nwrite a summary");
    expect(texts[2]).toContain('[user] part 1\n\n[call read_file] {"path":"a"}\n[result read_file] y');
    expect(texts[2]).toContain("…[7000 characters cut]…");
    expect(texts[2]).toContain("\n\n[assistant] done\n\n");
    expect(texts[2]?.length).toBeLessThan(9_100);
  });

  test("in a multi-part session, a shrunk summary keeps only the active background and puts earlier backgrounds in the transcript", async () => {
    const {
      session: s,
      calls,
      hooks,
    } = session([{ text: "part 1 done" }, { text: "part 2 active" }, { text: "summary" }]);

    s.send?.(`diff 1 ${"x".repeat(6_000)}`, true);
    s.send?.("part 1");
    await s.runTools(hooks, signal());

    s.send?.("diff 2 active", true);
    s.send?.("part 2");
    await s.runTools(hooks, signal());

    const outcome = await s.summarize?.("write a summary", signal(), { shrink: 0.35 });
    const texts = userTexts(calls[2]);

    expect(outcome).toMatchObject({ ok: true, summary: "summary" });
    expect(calls[2]?.toolChoice).toEqual({ type: "none" });
    expect(texts.slice(0, 2)).toEqual(["the context", "diff 2 active"]);
    expect(marked(calls[2])).toEqual([true, true, true, false]);
    expect(texts[2]).toContain("earlier message left out");
    expect(texts[2]).not.toContain("x".repeat(2_000));
  });

  test("reasoning blobs in assistant messages do not inflate the shrunk transcript budget", async () => {
    const { session: s, calls } = session([{ text: "summary" }]);
    const blob = "r".repeat(50_000);
    const messages = (s as unknown as { messages: ModelMessage[] }).messages;

    messages.push({
      role: "assistant",
      content: [
        { type: "reasoning", text: blob },
        { type: "text", text: "concise answer" },
      ],
    });

    const outcome = await s.summarize?.("write a summary", signal(), { shrink: 0.5 });
    const record = userTexts(calls[0]).at(-1) ?? "";

    expect(outcome).toMatchObject({ ok: true, summary: "summary" });
    expect(record).toContain("[assistant] concise answer");
    expect(record.length).toBeLessThan(1_000);
  });

  test("a refused request fails with context_overflow, a partial cut-off returns cutOff, an empty cut-off fails, and neither changes the session", async () => {
    const {
      session: s,
      calls,
      hooks,
    } = session([
      { text: "done" },
      { error: apiError("prompt is too long: 250000 tokens > 200000 maximum", 400) },
      { text: "## Done\nhalf a summ", finish: "length" },
      { text: "", finish: "length" },
      { text: "done" },
    ]);

    await s.runTools(hooks, signal());

    expect(await s.summarize?.("write a summary", signal())).toMatchObject({ ok: false, kind: "context_overflow" });

    expect(await s.summarize?.("write a summary", signal())).toMatchObject({
      ok: true,
      summary: "## Done\nhalf a summ",
      cutOff: true,
    });

    expect(await s.summarize?.("write a summary", signal())).toMatchObject({
      ok: false,
      kind: "model_error",
      cutOff: true,
      error: "the summary was cut off at the output limit",
    });

    await s.runTools(hooks, signal());

    expect(calls[4]?.prompt.length).toBe(3);
  });

  test("a tool step the provider refuses as too long fails with context_overflow, and any other error with model_error", async () => {
    const refused = session([read("a"), { error: apiError("Request too large", 413) }]);

    expect(await refused.session.runTools(refused.hooks, signal())).toMatchObject({
      ok: false,
      kind: "context_overflow",
      steps: 2,
    });

    const failed = session([{ error: apiError("overloaded", 529) }]);

    expect(await failed.session.runTools(failed.hooks, signal())).toMatchObject({ ok: false, kind: "model_error" });
  });
});

describe("the last steps of a session", () => {
  test("recent gives as many whole steps as fit, counted from the newest, and nothing of the stable start", async () => {
    const { session: s, hooks } = session([read("a"), read("b"), { text: "done" }]);

    s.send?.("the diff", true);
    s.send?.("part 1");

    expect(s.recent?.(1000)).toBe("");

    await s.runTools(hooks, signal());

    const stepA = '[call read_file] {"path":"a"}\n[result read_file] 1: x';
    const stepB = '[call read_file] {"path":"b"}\n[result read_file] 1: x';

    expect(s.recent?.(1000)).toBe(`${stepA}\n\n${stepB}\n\n[assistant] done`);
    expect(s.recent?.(80)).toBe(`${stepB}\n\n[assistant] done`);
    expect(s.recent?.(20)).toBe("[assistant] done");
  });
});

describe("SessionTranscript", () => {
  const step = (path: string, result: string): ModelMessage[] => [
    {
      role: "assistant",
      content: [
        { type: "text", text: `reading ${path}` },
        { type: "tool-call", toolCallId: path, toolName: "read_file", input: { path } },
      ],
    },
    {
      role: "tool",
      content: [
        { type: "tool-result", toolCallId: path, toolName: "read_file", output: { type: "text", value: result } },
      ],
    },
  ];

  const messages: ModelMessage[] = [
    { role: "user", content: "part 1" },
    ...step("a.ts", "a".repeat(3_000)),
    ...step("b.ts", "b".repeat(3_000)),
    { role: "user", content: "part 2" },
    ...step("c.ts", "c".repeat(3_000)),
  ];

  const transcript = new SessionTranscript(messages);
  const whole = transcript.fitted(Number.MAX_SAFE_INTEGER);

  test("a transcript that fits is written whole, each step as its text, its calls and its results", () => {
    expect(whole).toBe(
      [
        "[user] part 1",
        `[assistant] reading a.ts\n[call read_file] {"path":"a.ts"}\n[result read_file] ${"a".repeat(3_000)}`,
        `[assistant] reading b.ts\n[call read_file] {"path":"b.ts"}\n[result read_file] ${"b".repeat(3_000)}`,
        "[user] part 2",
        `[assistant] reading c.ts\n[call read_file] {"path":"c.ts"}\n[result read_file] ${"c".repeat(3_000)}`,
      ].join("\n\n"),
    );
  });

  test("the oldest steps lose detail first: results are cut, then left out, then the steps go, and the newest step and the user messages stay", () => {
    const cut = `${"a".repeat(1_000)}…[1000 characters cut]…${"a".repeat(1_000)}`;
    const oneCut = transcript.fitted(whole.length - 1);

    expect(SessionTranscript.CLIP_CHARS).toBe(2_000);
    expect(oneCut).toContain(`[result read_file] ${cut}\n\n`);
    expect(oneCut).toContain("b".repeat(3_000));

    const allCut = transcript.fitted(7_000);

    expect(allCut).not.toMatch(/a{1001}|b{1001}|c{1001}/);
    expect(allCut).toContain(`${"c".repeat(1_000)}…[1000 characters cut]…`);

    const bare = transcript.fitted(4_500);

    expect(bare).toContain("[result read_file] (left out, 3000 characters)\n\n[assistant] reading b.ts");
    expect(bare).toContain(`${"b".repeat(1_000)}…[1000 characters cut]…`);

    expect(transcript.fitted(0)).toBe(
      [
        "[2 older steps, 1 older message left out]",
        "[user] part 2",
        '[assistant] reading c.ts\n[call read_file] {"path":"c.ts"}\n[result read_file] (left out, 3000 characters)',
      ].join("\n\n"),
    );
  });

  test("fitted clips large older user messages first, drops them before the latest user message, and clips an oversized newest step", () => {
    const withLargeUsers = new SessionTranscript([
      { role: "user", content: `old diff ${"u".repeat(10_000)}` },
      { role: "user", content: "latest user task" },
      ...step("d.ts", "d".repeat(10_000)),
    ]);

    const clipped = withLargeUsers.fitted(6_000);

    expect(clipped).toContain("characters cut]…");
    expect(clipped).toContain("[user] latest user task");

    const tight = withLargeUsers.fitted(150);

    expect(tight).toStartWith("[1 older message left out]\n\n[user] latest user task");
    expect(tight.length).toBeLessThanOrEqual(200);

    const hugeOnlyStep = new SessionTranscript([
      { role: "assistant", content: [{ type: "text", text: "e".repeat(1_000) }] },
    ]).fitted(400);

    expect(hugeOnlyStep.length).toBeLessThanOrEqual(450);
    expect(hugeOnlyStep).toContain("characters cut]…");
  });

  test("recent cuts the newest step when it alone is too long, and never splits a surrogate pair", () => {
    const newest = new SessionTranscript(step("c.ts", "c".repeat(3_000)));

    expect(newest.recent(2_500)).toContain("…[1000 characters cut]…");

    expect(newest.recent(200)).toBe(
      '[assistant] reading c.ts\n[call read_file] {"path":"c.ts"}\n[result read_file] (left out, 3000 characters)',
    );

    const short = newest.recent(40);

    expect(short.length).toBeLessThan(80);
    expect(short).toStartWith("[assistant] reading ");

    const emoji = new SessionTranscript(step("d.ts", "😀".repeat(1_500))).fitted(0);

    expect(emoji.isWellFormed()).toBe(true);
  });
});

describe("isContextOverflow", () => {
  test("the status 413 and the texts the providers use are recognised, also in a retried call and in a cause", () => {
    const texts = [
      "prompt is too long: 250000 tokens > 200000 maximum",
      "This model's maximum context length is 128000 tokens. However, your messages resulted in 130000 tokens.",
      "Your input exceeds the context window of this model.",
      "Input is too long for requested model.",
      "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).",
      "Please reduce the length of the messages or completion.",
      "Too many tokens in your input.",
      "input length and max_tokens exceed context limit",
    ];

    for (const text of texts) expect(isContextOverflow(apiError(text, 400))).toBe(true);

    expect(isContextOverflow(apiError("Request Entity Too Large", 413))).toBe(true);
    expect(isContextOverflow(apiError("Bad request", 400, '{"error":{"code":"context_length_exceeded"}}'))).toBe(true);
    expect(isContextOverflow(new Error("request failed", { cause: apiError("prompt is too long", 400) }))).toBe(true);

    const retried = new RetryError({
      message: "failed after 3 attempts",
      reason: "maxRetriesExceeded",
      errors: [apiError("overloaded", 529), apiError("prompt is too long", 400)],
    });

    expect(isContextOverflow(retried)).toBe(true);
  });

  test("other errors are no overflow", () => {
    for (const error of [
      apiError("overloaded", 529),
      apiError("rate limit", 429),
      new Error("aborted"),
      "text",
      null,
    ]) {
      expect(isContextOverflow(error)).toBe(false);
    }
  });
});
