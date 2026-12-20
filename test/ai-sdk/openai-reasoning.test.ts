import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createOpenAI } from "@ai-sdk/openai";
import { z } from "zod";
import { AiSdkAdapter, OpenAiAdapter } from "../../src/ai-sdk/index.ts";
import { ChatReasoning } from "../../src/ai-sdk/provider/ChatReasoning.ts";
import type { FetchLike } from "../../src/ai-sdk/provider/types/openai.ts";
import type { SessionRecord, ToolPhaseHooks } from "../../src/index.ts";
import type { SeenRequest } from "./types/openai.ts";

const OUTPUT = z.strictObject({ n: z.int() });

const INPUT = {
  instructions: "system text",
  context: "user text",
  tools: [{ name: "read_file", description: "read a file", input: z.object({ path: z.string() }), uses: [] }],
};

const seen: SeenRequest[] = [];

let handler: (request: SeenRequest) => Response | Promise<Response> = () =>
  Response.json({ error: { message: "unexpected request" } }, { status: 500 });

const globals = globalThis as Record<string, unknown>;

const warnings = globals.AI_SDK_LOG_WARNINGS;

let server: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  globals.AI_SDK_LOG_WARNINGS = false;

  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const entry = {
        path: new URL(request.url).pathname,
        body: (await request.json()) as Record<string, unknown>,
      };

      seen.push(entry);

      return handler(entry);
    },
  });
});

beforeEach(() => {
  seen.length = 0;
});

afterAll(() => {
  server.stop(true);
  globals.AI_SDK_LOG_WARNINGS = warnings;
});

function url(): string {
  return `http://127.0.0.1:${server.port}/v1`;
}

function client(model = "glm-5.4"): AiSdkAdapter {
  return AiSdkAdapter.fromSettings(
    { provider: "openai", model, apiKey: "test-key", baseUrl: url(), zdr: false, maxRetries: 0 },
    new OpenAiAdapter(),
  );
}

function chatJson(message: Record<string, unknown>, finishReason: string): Response {
  return Response.json({
    id: "chatcmpl_1",
    object: "chat.completion",
    created: 1,
    model: "glm-5.4",
    choices: [{ index: 0, message: { role: "assistant", content: null, ...message }, finish_reason: finishReason }],
    usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
  });
}

function pulledStream(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;

  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[index++];

      if (next === undefined) {
        controller.close();

        return;
      }

      controller.enqueue(next);
    },
  });
}

function sseResponse(chunks: readonly Uint8Array[], contentType = "text/event-stream; charset=utf-8"): Response {
  return new Response(pulledStream(chunks), {
    status: 200,
    headers: contentType === "" ? {} : { "content-type": contentType },
  });
}

function sseLine(data: unknown): string {
  return `data: ${JSON.stringify(data)}\n\n`;
}

function assistantMessages(body: Record<string, unknown>): Record<string, unknown>[] {
  return (body.messages as Record<string, unknown>[]).filter((message) => message.role === "assistant");
}

function hooks(onText?: (delta: string) => void, onRunTool?: () => Promise<void>): ToolPhaseHooks {
  return {
    runTool: async (call) => {
      if (onRunTool !== undefined) await onRunTool();

      return { id: call.id, name: call.name, output: "file text", isError: false };
    },
    shouldStop: () => false,
    onUsage: () => {},
    onRefusedCall: () => {},
    onCutOffCall: () => {},
    ...(onText === undefined ? {} : { onText }),
  };
}

describe("openai-compatible chat reasoning preservation", () => {
  test("non-streaming: carries reasoning_content across tool turns, finalize, and recorded session resume without leaking into text", async () => {
    const queue = [
      chatJson(
        {
          reasoning_content: "first step reasoning",
          tool_calls: [
            { id: "call_1", type: "function", function: { name: "read_file", arguments: '{"path":"a.ts"}' } },
          ],
        },
        "tool_calls",
      ),
      chatJson({ reasoning_content: "second step reasoning", content: "Done" }, "stop"),
      chatJson({ reasoning_content: "final reasoning", content: '{"n":42}' }, "stop"),
      chatJson({ content: "resumed ok" }, "stop"),
    ];

    handler = () => queue.shift() as Response;

    const adapter = client();
    const session = adapter.start(INPUT);
    const toolPhase = await session.runTools(hooks(), new AbortController().signal);
    const final = await session.finalize("report", OUTPUT, new AbortController().signal);

    expect(toolPhase).toEqual({ ok: true, steps: 2, text: "Done" });
    expect(final).toMatchObject({ ok: true, value: { n: 42 } });
    expect(seen).toHaveLength(3);

    expect(
      assistantMessages(seen[1]?.body ?? {}).map((message) => ({
        content: message.content ?? null,
        reasoning_content: message.reasoning_content,
      })),
    ).toEqual([{ content: null, reasoning_content: "first step reasoning" }]);

    expect(
      assistantMessages(seen[2]?.body ?? {}).map((message) => ({
        content: message.content ?? null,
        reasoning_content: message.reasoning_content,
      })),
    ).toEqual([
      { content: null, reasoning_content: "first step reasoning" },
      { content: "Done", reasoning_content: "second step reasoning" },
    ]);

    const recorded = session.record?.();

    if (recorded === undefined) throw new Error("expected a session record");

    const resumed = client().start({ ...INPUT, record: recorded });
    const reply = await resumed.reply?.("follow up", new AbortController().signal);

    expect(reply).toMatchObject({ ok: true, text: "resumed ok" });
    expect(seen).toHaveLength(4);

    expect(
      assistantMessages(seen[3]?.body ?? {}).map((message) => ({
        content: message.content ?? null,
        reasoning_content: message.reasoning_content,
      })),
    ).toEqual([
      { content: null, reasoning_content: "first step reasoning" },
      { content: "Done", reasoning_content: "second step reasoning" },
    ]);
  });

  test("streaming: deterministic split UTF-8, multiline SSE data events, CRLF/CR endings, and non-SSE content-type", async () => {
    const encoder = new TextEncoder();
    const recordedBodies: Record<string, unknown>[] = [];

    const firstEvent = JSON.stringify({
      id: "c1",
      object: "chat.completion.chunk",
      created: 1,
      model: "glm-5.4",
      choices: [{ index: 0, delta: { role: "assistant", reasoning_content: "think ü" }, finish_reason: null }],
    });

    const splitJsonAt = firstEvent.indexOf('"delta"');

    const step1Prefix = `data: ${firstEvent.slice(0, splitJsonAt)}\r\ndata: ${firstEvent.slice(splitJsonAt)}\r\n\r\n`;

    const step1Rest = [
      `: keep-alive comment\r`,
      `data: ${JSON.stringify({
        id: "c1",
        object: "chat.completion.chunk",
        created: 1,
        model: "glm-5.4",
        choices: [{ index: 0, delta: { reasoning_content: " more" }, finish_reason: null }],
      })}\r\r`,
      `data: ${JSON.stringify({
        id: "c1",
        object: "chat.completion.chunk",
        created: 1,
        model: "glm-5.4",
        choices: [
          {
            index: 0,
            delta: {
              content: "checking",
              tool_calls: [
                {
                  index: 0,
                  id: "call_s1",
                  type: "function",
                  function: { name: "read_file", arguments: '{"path":"a.ts"}' },
                },
              ],
            },
            finish_reason: null,
          },
        ],
      })}\n\n`,
      `data: ${JSON.stringify({
        id: "c1",
        object: "chat.completion.chunk",
        created: 1,
        model: "glm-5.4",
        choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      })}\n\n`,
      "data: [DONE]",
    ].join("");

    const prefixBytes = encoder.encode(step1Prefix);
    const crSplitAt = prefixBytes.indexOf(0x0d) + 1;
    const utf8SplitAt = prefixBytes.indexOf(0xc3) + 1;

    const step1Chunks = [
      prefixBytes.slice(0, crSplitAt),
      prefixBytes.slice(crSplitAt, utf8SplitAt),
      prefixBytes.slice(utf8SplitAt),
      encoder.encode(step1Rest),
    ];

    const step2 = [
      sseLine({
        id: "c2",
        object: "chat.completion.chunk",
        created: 1,
        model: "glm-5.4",
        choices: [
          { index: 0, delta: { role: "assistant", reasoning_content: "closing thought" }, finish_reason: null },
        ],
      }),
      sseLine({
        id: "c2",
        object: "chat.completion.chunk",
        created: 1,
        model: "glm-5.4",
        choices: [{ index: 0, delta: { content: "All good" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 150, completion_tokens: 15, total_tokens: 165 },
      }),
      "data: [DONE]\n\n",
    ].join("");

    let call = 0;

    const fakeFetch: FetchLike = async (_input, init) => {
      recordedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      call++;

      if (call === 1) return sseResponse(step1Chunks, "text/plain");

      return sseResponse([encoder.encode(step2)], "");
    };

    const reasoning = new ChatReasoning(fakeFetch);

    const openai = createOpenAI({
      apiKey: "test-key",
      baseURL: "http://fake.local/v1",
      fetch: reasoning.fetch as typeof fetch,
    });

    const adapter = new AiSdkAdapter({
      provider: "openai",
      modelId: "glm-5.4",
      model: reasoning.wrap(openai.chat("glm-5.4")),
      maxRetries: 0,
    });

    const deltas: string[] = [];

    const outcome = await adapter.start(INPUT).runTools(
      hooks((delta) => {
        deltas.push(delta);
      }),
      new AbortController().signal,
    );

    expect(outcome).toEqual({ ok: true, steps: 2, text: "All good" });
    expect(deltas.join("")).toBe("checkingAll good");
    expect(recordedBodies).toHaveLength(2);

    expect(
      assistantMessages(recordedBodies[1] ?? {}).map((message) => ({
        content: message.content ?? null,
        reasoning_content: message.reasoning_content,
      })),
    ).toEqual([{ content: "checking", reasoning_content: "think ü more" }]);
  });

  test("preserves explicitly empty reasoning_content on both non-streaming and streaming follow-ups", async () => {
    const encoder = new TextEncoder();

    const queue = [
      chatJson(
        {
          reasoning_content: "",
          tool_calls: [
            { id: "call_e1", type: "function", function: { name: "read_file", arguments: '{"path":"a.ts"}' } },
          ],
        },
        "tool_calls",
      ),
      chatJson({ content: "Non-stream done" }, "stop"),
    ];

    handler = () => queue.shift() as Response;

    const nonStream = await client().start(INPUT).runTools(hooks(), new AbortController().signal);

    expect(nonStream).toEqual({ ok: true, steps: 2, text: "Non-stream done" });

    const nonStreamAssistant = assistantMessages(seen[1]?.body ?? {})[0];

    expect(nonStreamAssistant).toBeDefined();
    expect(Object.hasOwn(nonStreamAssistant as object, "reasoning_content")).toBe(true);
    expect(nonStreamAssistant?.reasoning_content).toBe("");

    seen.length = 0;

    const streamStep1 = [
      sseLine({
        id: "e1",
        object: "chat.completion.chunk",
        created: 1,
        model: "glm-5.4",
        choices: [
          {
            index: 0,
            delta: {
              role: "assistant",
              reasoning_content: "",
              tool_calls: [
                {
                  index: 0,
                  id: "call_e2",
                  type: "function",
                  function: { name: "read_file", arguments: '{"path":"a.ts"}' },
                },
              ],
            },
            finish_reason: null,
          },
        ],
      }),
      sseLine({
        id: "e1",
        object: "chat.completion.chunk",
        created: 1,
        model: "glm-5.4",
        choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
      }),
      "data: [DONE]\n\n",
    ].join("");

    const streamStep2 = [
      sseLine({
        id: "e2",
        object: "chat.completion.chunk",
        created: 1,
        model: "glm-5.4",
        choices: [{ index: 0, delta: { content: "Stream done" }, finish_reason: "stop" }],
      }),
      "data: [DONE]\n\n",
    ].join("");

    let streamCall = 0;

    handler = () => {
      streamCall++;

      return sseResponse([encoder.encode(streamCall === 1 ? streamStep1 : streamStep2)]);
    };

    const streamed = await client()
      .start(INPUT)
      .runTools(
        hooks(() => {}),
        new AbortController().signal,
      );

    expect(streamed).toEqual({ ok: true, steps: 2, text: "Stream done" });

    const streamAssistant = assistantMessages(seen[1]?.body ?? {})[0];

    expect(streamAssistant).toBeDefined();
    expect(Object.hasOwn(streamAssistant as object, "reasoning_content")).toBe(true);
    expect(streamAssistant?.reasoning_content).toBe("");
  });

  test("resumed sessions do not replay foreign provider reasoning parts as Chat reasoning_content", async () => {
    handler = () => chatJson({ content: "ok" }, "stop");

    const foreignRecord: SessionRecord = {
      kind: "ai-sdk",
      state: {
        stableEnd: 0,
        messages: [
          { role: "user", content: "user text" },
          {
            role: "assistant",
            content: [
              {
                type: "reasoning",
                text: "anthropic internal thinking",
                providerOptions: { anthropic: { signature: "sig-1" } },
              },
              { type: "text", text: "earlier reply" },
            ],
          },
        ],
      },
    };

    const resumed = client().start({ ...INPUT, record: foreignRecord });
    const reply = await resumed.reply?.("continue", new AbortController().signal);

    expect(reply).toMatchObject({ ok: true, text: "ok" });
    expect(seen).toHaveLength(1);

    const assistant = assistantMessages(seen[0]?.body ?? {})[0];

    expect(assistant).toBeDefined();
    expect(Object.hasOwn(assistant as object, "reasoning_content")).toBe(false);
  });

  test("parallel sessions sharing one adapter keep each session's reasoning_content isolated under barrier overlap", async () => {
    handler = async (request) => {
      const messages = request.body.messages as Record<string, unknown>[];
      const tag = String(messages[1]?.content ?? "");
      const assistants = assistantMessages(request.body);

      if (assistants.length === 0) {
        return chatJson(
          {
            reasoning_content: `reason-for-${tag}`,
            tool_calls: [
              { id: `call_${tag}`, type: "function", function: { name: "read_file", arguments: '{"path":"a.ts"}' } },
            ],
          },
          "tool_calls",
        );
      }

      return chatJson({ content: `done-${tag}` }, "stop");
    };

    let arrived = 0;
    let releaseBarrier: (() => void) | undefined;

    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });

    const waitAtBarrier = async (): Promise<void> => {
      arrived++;

      if (arrived === 2) releaseBarrier?.();

      await barrier;
    };

    const shared = client();
    const sessionA = shared.start({ ...INPUT, context: "session-A" });
    const sessionB = shared.start({ ...INPUT, context: "session-B" });

    const [outcomeA, outcomeB] = await Promise.all([
      sessionA.runTools(hooks(undefined, waitAtBarrier), new AbortController().signal),
      sessionB.runTools(hooks(undefined, waitAtBarrier), new AbortController().signal),
    ]);

    expect(outcomeA).toEqual({ ok: true, steps: 2, text: "done-session-A" });
    expect(outcomeB).toEqual({ ok: true, steps: 2, text: "done-session-B" });

    const secondCalls = seen.filter((request) => assistantMessages(request.body).length === 1);

    expect(secondCalls).toHaveLength(2);

    for (const request of secondCalls) {
      const tag = String((request.body.messages as Record<string, unknown>[])[1]?.content ?? "");
      const reasoning = assistantMessages(request.body)[0]?.reasoning_content;

      expect(reasoning).toBe(`reason-for-${tag}`);
    }
  });

  test("surfaces malformed SSE JSON events instead of silently dropping reasoning", async () => {
    const encoder = new TextEncoder();

    const fakeFetch: FetchLike = async () =>
      sseResponse([encoder.encode("data: {malformed-json\n\n"), encoder.encode("data: [DONE]\n\n")]);

    const reasoning = new ChatReasoning(fakeFetch);

    const openai = createOpenAI({
      apiKey: "test-key",
      baseURL: "http://fake.local/v1",
      fetch: reasoning.fetch as typeof fetch,
    });

    const adapter = new AiSdkAdapter({
      provider: "openai",
      modelId: "glm-5.4",
      model: reasoning.wrap(openai.chat("glm-5.4")),
      maxRetries: 0,
    });

    const outcome = await adapter.start(INPUT).runTools(
      hooks(() => {}),
      new AbortController().signal,
    );

    expect(outcome.ok).toBe(false);
  });

  test("surfaces malformed outbound JSON instead of silently skipping reasoning replay", async () => {
    const reasoning = new ChatReasoning(async () => chatJson({ content: "ok" }, "stop"));

    const wrapped = reasoning.wrap({
      specificationVersion: "v3",
      provider: "openai.chat",
      modelId: "glm-5.4",
      supportedUrls: {},
      doGenerate: async () => {
        await reasoning.fetch("http://fake.local/v1/chat/completions", { method: "POST", body: "{not-json" });

        return {
          content: [],
          finishReason: { unified: "stop", raw: "stop" },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
          warnings: [],
        };
      },
      doStream: async () => {
        throw new Error("not used");
      },
    });

    await expect(
      wrapped.doGenerate({
        prompt: [
          { role: "user", content: [{ type: "text", text: "hi" }] },
          {
            role: "assistant",
            content: [
              { type: "reasoning", text: "thought", providerOptions: { openaiChatReasoning: { present: true } } },
              { type: "text", text: "ok" },
            ],
          },
          { role: "user", content: [{ type: "text", text: "next" }] },
        ],
      }),
    ).rejects.toThrow();
  });

  test("a server that returns no reasoning_content receives no reasoning_content field on assistant messages", async () => {
    const queue = [
      chatJson(
        {
          tool_calls: [
            { id: "call_1", type: "function", function: { name: "read_file", arguments: '{"path":"a.ts"}' } },
          ],
        },
        "tool_calls",
      ),
      chatJson({ content: "Done" }, "stop"),
    ];

    handler = () => queue.shift() as Response;

    const session = client().start(INPUT);

    expect(await session.runTools(hooks(), new AbortController().signal)).toEqual({ ok: true, steps: 2, text: "Done" });
    expect(seen).toHaveLength(2);

    const assistant = assistantMessages(seen[1]?.body ?? {})[0];

    expect(assistant).toBeDefined();
    expect(Object.hasOwn(assistant as object, "reasoning_content")).toBe(false);
  });
});
