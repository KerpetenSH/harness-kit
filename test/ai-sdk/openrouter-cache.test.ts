import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { z } from "zod";
import { AiSdkAdapter, OpenRouterAdapter } from "../../src/ai-sdk/index.ts";
import type { CallUsage, ToolPhaseHooks } from "../../src/index.ts";

const INPUT = {
  instructions: "system text",
  context: "user text",
  tools: [{ name: "read_file", description: "read a file", input: z.object({ path: z.string() }), uses: [] }],
};

const OUTPUT = z.strictObject({ n: z.int() });

const USAGE = {
  prompt_tokens: 1000,
  completion_tokens: 10,
  total_tokens: 1010,
  prompt_tokens_details: { cached_tokens: 900, cache_write_tokens: 80 },
};

const TOOL_CALLS = ["a", "b", "c"].map((path, index) => ({
  id: `call-${index}`,
  type: "function",
  function: { name: "read_file", arguments: JSON.stringify({ path }) },
}));

const requests: { headers: Record<string, string>; body: Record<string, unknown> }[] = [];

const globals = globalThis as Record<string, unknown>;

const warnings = globals.AI_SDK_LOG_WARNINGS;

let server: ReturnType<typeof Bun.serve>;

function completion(message: Record<string, unknown>, finishReason: string) {
  return {
    id: "gen-1",
    object: "chat.completion",
    created: 1,
    model: "test/model",
    choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: finishReason }],
    usage: USAGE,
  };
}

function answerFor(count: number) {
  if (count === 1) return completion({ content: null, tool_calls: TOOL_CALLS }, "tool_calls");
  if (count === 2) return completion({ content: "done" }, "stop");

  return completion({ content: JSON.stringify({ n: 1 }) }, "stop");
}

beforeAll(() => {
  globals.AI_SDK_LOG_WARNINGS = false;

  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      requests.push({
        headers: Object.fromEntries(request.headers.entries()),
        body: (await request.json()) as Record<string, unknown>,
      });

      return Response.json(answerFor(requests.length));
    },
  });
});

afterAll(() => {
  server.stop(true);
  globals.AI_SDK_LOG_WARNINGS = warnings;
});

function url(): string {
  return `http://127.0.0.1:${server.port}/v1`;
}

function hooks(usage: CallUsage[]): ToolPhaseHooks {
  return {
    runTool: async (call) => ({ id: call.id, name: call.name, output: "text", isError: false }),
    shouldStop: () => false,
    onUsage: (call) => {
      usage.push(call);
    },
    onRefusedCall: () => {},
    onCutOffCall: () => {},
  };
}

async function session(endpoint: "default" | "base_url") {
  requests.length = 0;

  const settings = {
    provider: "openrouter" as const,
    model: "test/model",
    apiKey: "test-key",
    zdr: false,
    maxRetries: 0,
    ...(endpoint === "base_url" ? { baseUrl: url() } : {}),
  };

  const client =
    endpoint === "base_url"
      ? AiSdkAdapter.fromSettings(settings)
      : AiSdkAdapter.fromSettings(settings, new OpenRouterAdapter(url()));

  const usage: CallUsage[] = [];
  const started = client.start(INPUT);
  const tools = await started.runTools(hooks(usage), new AbortController().signal);
  const final = await started.finalize("report", OUTPUT, new AbortController().signal);

  return { tools, final, usage, sent: [...requests] };
}

function marks(value: unknown): number {
  return JSON.stringify(value).split('"cache_control"').length - 1;
}

function messages(body: Record<string, unknown>): Record<string, unknown>[] {
  return body.messages as Record<string, unknown>[];
}

describe("openrouter session identity", () => {
  test("every request of a session carries the same x-session-id header, and another session another one", async () => {
    const first = await session("default");
    const second = await session("default");
    const ids = [...first.sent, ...second.sent].map((request) => request.headers["x-session-id"]);

    expect(first.tools).toEqual({ ok: true, steps: 2, text: "done" });
    expect(first.final.ok).toBe(true);
    expect(ids).toHaveLength(6);
    expect(typeof ids[0]).toBe("string");
    expect(new Set(ids.slice(0, 3)).size).toBe(1);
    expect(new Set(ids.slice(3)).size).toBe(1);
    expect(ids[3]).not.toBe(ids[0]);
  });

  test("the session id is a header only, also behind another base URL, and no body field", async () => {
    const { sent } = await session("base_url");

    expect(sent).toHaveLength(3);

    for (const { headers, body } of sent) {
      expect(typeof headers["x-session-id"]).toBe("string");
      expect(Object.keys(body)).not.toContain("session_id");
      expect(Object.keys(body)).not.toContain("prompt_cache_key");
    }
  });

  test("the adapter gives a session only the header", () => {
    expect(new OpenRouterAdapter().sessionIdentity("id-1")).toEqual({
      headers: { "x-session-id": "id-1" },
      providerOptions: {},
    });
  });
});

describe("openrouter cache marks", () => {
  test("after a step with three tool calls only the last tool result carries the mark, so no request has more than four", async () => {
    const { sent } = await session("default");
    const [, afterTools, final] = sent;
    const tools = messages(afterTools?.body ?? {}).filter((message) => message.role === "tool");

    expect(tools.map((message) => message.tool_call_id)).toEqual(["call-0", "call-1", "call-2"]);
    expect(tools.map((message) => message.cache_control)).toEqual([undefined, undefined, { type: "ephemeral" }]);

    expect(sent.map((request) => marks(request.body))).toEqual([2, 3, 3]);

    expect(
      messages(final?.body ?? {})
        .filter((message) => message.role === "tool")
        .map((message) => marks(message)),
    ).toEqual([0, 0, 0]);
  });

  test("a marked tool message without a tool result is refused before any request", async () => {
    requests.length = 0;

    const model = new OpenRouterAdapter(url()).languageModel({
      provider: "openrouter",
      model: "test/model",
      apiKey: "test-key",
      zdr: false,
    });

    const call = model.doGenerate({
      prompt: [
        {
          role: "tool",
          content: [],
          providerOptions: { openrouter: { cacheControl: { type: "ephemeral" } } },
        },
      ],
    });

    await expect(call).rejects.toThrow("a tool message marked for the prompt cache has no tool result");
    expect(requests).toHaveLength(0);
  });

  test("behind another base URL no request carries a mark", async () => {
    const { sent } = await session("base_url");

    expect(sent.map((request) => marks(request.body))).toEqual([0, 0, 0]);
  });

  test("placing a cache mark on an assistant message keeps its existing openrouter provider options", async () => {
    requests.length = 0;

    const client = AiSdkAdapter.fromSettings(
      { provider: "openrouter", model: "test/model", apiKey: "test-key", zdr: false, maxRetries: 0 },
      new OpenRouterAdapter(url()),
    );

    const started = client.start({
      ...INPUT,
      record: {
        kind: "ai-sdk",
        state: {
          messages: [
            { role: "user", content: "user text" },
            {
              role: "assistant",
              content: [{ type: "text", text: "prior answer" }],
              providerOptions: {
                openrouter: {
                  reasoning_details: [{ type: "reasoning.text", text: "kept thought", signature: "sig-1" }],
                },
              },
            },
          ],
          stableEnd: 0,
        },
      },
    });

    const outcome = await started.runTools(hooks([]), new AbortController().signal);

    expect(outcome.ok).toBe(true);
    expect(requests.length).toBeGreaterThanOrEqual(1);

    const assistant = messages(requests[0]?.body ?? {}).find((message) => message.role === "assistant");

    expect(assistant?.reasoning_details).toEqual([
      { type: "reasoning.text", text: "kept thought", signature: "sig-1" },
    ]);

    expect(marks(assistant)).toBe(1);
  });
});

describe("openrouter usage", () => {
  test("cache reads and writes from prompt_tokens_details reach the step and final usage", async () => {
    const { usage, final } = await session("default");
    const expected = { inputTokens: 1000, outputTokens: 10, cacheReadTokens: 900, cacheWriteTokens: 80 };

    expect(usage).toEqual([expected, expected]);
    expect(final.usage).toEqual([expected]);
  });
});
