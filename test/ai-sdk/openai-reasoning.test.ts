import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { z } from "zod";
import { AiSdkAdapter, OpenAiAdapter } from "../../src/ai-sdk/index.ts";
import type { ToolPhaseHooks } from "../../src/index.ts";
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

function sseResponse(chunks: readonly Uint8Array[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);

      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
}

function sseLine(data: unknown): string {
  return `data: ${JSON.stringify(data)}\n\n`;
}

function assistantMessages(body: Record<string, unknown>): Record<string, unknown>[] {
  return (body.messages as Record<string, unknown>[]).filter((message) => message.role === "assistant");
}

function hooks(onText?: (delta: string) => void): ToolPhaseHooks {
  return {
    runTool: async (call) => ({ id: call.id, name: call.name, output: "file text", isError: false }),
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

    expect(assistantMessages(seen[1]?.body ?? {}).map((message) => message.reasoning_content)).toEqual([
      "first step reasoning",
    ]);

    expect(assistantMessages(seen[2]?.body ?? {}).map((message) => message.reasoning_content)).toEqual([
      "first step reasoning",
      "second step reasoning",
    ]);

    const recorded = session.record?.();

    if (recorded === undefined) throw new Error("expected a session record");

    const resumed = client().start({ ...INPUT, record: recorded });
    const reply = await resumed.reply?.("follow up", new AbortController().signal);

    expect(reply).toMatchObject({ ok: true, text: "resumed ok" });
    expect(seen).toHaveLength(4);

    expect(assistantMessages(seen[3]?.body ?? {}).map((message) => message.reasoning_content)).toEqual([
      "first step reasoning",
      "second step reasoning",
    ]);
  });

  test("streaming: accumulates chunked SSE delta.reasoning_content without emitting it to onText and resends it next step", async () => {
    const encoder = new TextEncoder();

    const step1 = [
      sseLine({
        id: "c1",
        object: "chat.completion.chunk",
        created: 1,
        model: "glm-5.4",
        choices: [{ index: 0, delta: { role: "assistant", reasoning_content: "think ü" }, finish_reason: null }],
      }),
      sseLine({
        id: "c1",
        object: "chat.completion.chunk",
        created: 1,
        model: "glm-5.4",
        choices: [{ index: 0, delta: { reasoning_content: " more" }, finish_reason: null }],
      }),
      sseLine({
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
      }),
      sseLine({
        id: "c1",
        object: "chat.completion.chunk",
        created: 1,
        model: "glm-5.4",
        choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      }),
      "data: [DONE]",
    ].join("");

    const fullBytes = encoder.encode(step1);
    const splitAt = fullBytes.indexOf(0xc3) + 1;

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

    handler = () => {
      call++;

      if (call === 1) return sseResponse([fullBytes.slice(0, splitAt), fullBytes.slice(splitAt)]);

      return sseResponse([encoder.encode(step2)]);
    };

    const deltas: string[] = [];
    const session = client().start(INPUT);

    const outcome = await session.runTools(
      hooks((delta) => {
        deltas.push(delta);
      }),
      new AbortController().signal,
    );

    expect(outcome).toEqual({ ok: true, steps: 2, text: "All good" });
    expect(deltas.join("")).toBe("checkingAll good");
    expect(seen).toHaveLength(2);

    expect(assistantMessages(seen[1]?.body ?? {}).map((message) => message.reasoning_content)).toEqual([
      "think ü more",
    ]);
  });

  test("parallel sessions sharing one adapter keep each session's reasoning_content isolated", async () => {
    handler = async (request) => {
      const messages = request.body.messages as Record<string, unknown>[];
      const tag = String(messages[1]?.content ?? "");
      const assistants = assistantMessages(request.body);

      if (assistants.length === 0) {
        await Bun.sleep(tag === "session-A" ? 30 : 5);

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

    const shared = client();
    const sessionA = shared.start({ ...INPUT, context: "session-A" });
    const sessionB = shared.start({ ...INPUT, context: "session-B" });

    const [outcomeA, outcomeB] = await Promise.all([
      sessionA.runTools(hooks(), new AbortController().signal),
      sessionB.runTools(hooks(), new AbortController().signal),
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
