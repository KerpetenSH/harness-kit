import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { z } from "zod";
import { AiSdkAdapter, type ModelSettings, OpenAiAdapter } from "../../src/ai-sdk/index.ts";
import type { CallUsage, ToolPhaseHooks } from "../../src/index.ts";

const OUTPUT = z.strictObject({ n: z.int() });

const INPUT = {
  instructions: "system text",
  context: "user text",
  tools: [{ name: "read_file", description: "read a file", input: z.object({ path: z.string() }), uses: [] }],
  output: OUTPUT,
};

const BREAKPOINT = { mode: "explicit" };

const BREAKPOINT_MODELS = ["gpt-5.6", "gpt-5.6-sol", "gpt-5.10", "gpt-6", "gpt-6-astra", "gpt-6.2-sol", "gpt-7.1"];

const KEY_MODELS = ["gpt-5.5", "gpt-5.5-pro", "gpt-5.1", "gpt-5", "gpt-4.1", "o3", "ft:gpt-6.2-sol:org::id", "model"];

const seen: { path: string; body: Record<string, unknown> }[] = [];

const answers: Response[] = [];

const globals = globalThis as Record<string, unknown>;

const warnings = globals.AI_SDK_LOG_WARNINGS;

let server: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  globals.AI_SDK_LOG_WARNINGS = false;

  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      seen.push({ path: new URL(request.url).pathname, body: (await request.json()) as Record<string, unknown> });

      return (
        answers.shift() ??
        Response.json(
          { error: { message: "refused by the test server", type: "invalid_request_error" } },
          { status: 400 },
        )
      );
    },
  });
});

beforeEach(() => {
  seen.length = 0;
  answers.length = 0;
});

afterAll(() => {
  server.stop(true);
  globals.AI_SDK_LOG_WARNINGS = warnings;
});

function url(): string {
  return `http://127.0.0.1:${server.port}/v1`;
}

function settings(model: string, endpoint: "default" | "base_url" = "default"): ModelSettings {
  return {
    provider: "openai",
    model,
    apiKey: "test-key",
    zdr: false,
    ...(endpoint === "base_url" ? { baseUrl: url() } : {}),
  };
}

function client(model: string, endpoint: "default" | "base_url" = "default"): AiSdkAdapter {
  const adapter = endpoint === "base_url" ? new OpenAiAdapter() : new OpenAiAdapter(url());

  return AiSdkAdapter.fromSettings({ ...settings(model, endpoint), maxRetries: 0 }, adapter);
}

function responsesUsage(cached: number): Record<string, unknown> {
  return {
    input_tokens: 2000,
    output_tokens: 10,
    input_tokens_details: { cached_tokens: cached },
    output_tokens_details: { reasoning_tokens: 0 },
  };
}

function responsesAnswer(output: readonly Record<string, unknown>[], cached: number): Response {
  return Response.json({
    id: "resp_1",
    created_at: 1,
    model: "m",
    output,
    incomplete_details: null,
    usage: responsesUsage(cached),
  });
}

function responsesToolCall(): Response {
  const call = { type: "function_call", id: "fc_1", call_id: "call_1", name: "read_file" };

  return responsesAnswer([{ ...call, arguments: '{"path":"a.ts"}', status: "completed" }], 0);
}

function responsesText(text: string, cached: number): Response {
  const item = { type: "message", id: "msg_1", role: "assistant", status: "completed" };

  return responsesAnswer([{ ...item, content: [{ type: "output_text", text, annotations: [] }] }], cached);
}

function chatAnswer(message: Record<string, unknown>, finish: string, cached: number | undefined): Response {
  return Response.json({
    id: "chatcmpl_1",
    object: "chat.completion",
    created: 1,
    model: "m",
    choices: [{ index: 0, message: { role: "assistant", content: null, ...message }, finish_reason: finish }],
    usage: {
      prompt_tokens: 2000,
      completion_tokens: 10,
      total_tokens: 2010,
      ...(cached === undefined ? {} : { prompt_tokens_details: { cached_tokens: cached } }),
    },
  });
}

function chatToolCall(cached: number | undefined): Response {
  const call = { id: "call_1", type: "function", function: { name: "read_file", arguments: '{"path":"a.ts"}' } };

  return chatAnswer({ tool_calls: [call] }, "tool_calls", cached);
}

function hooks(usage: CallUsage[], shouldStop: () => boolean = () => false): ToolPhaseHooks {
  return {
    runTool: async (call) => ({ id: call.id, name: call.name, output: "file text", isError: false }),
    shouldStop,
    onUsage: (call) => {
      usage.push(call);
    },
    onRefusedCall: () => {},
    onCutOffCall: () => {},
  };
}

async function oneSession(model: string, endpoint: "default" | "base_url" = "default"): Promise<void> {
  const session = client(model, endpoint).start(INPUT);

  await session.runTools(
    hooks([], () => true),
    new AbortController().signal,
  );

  await session.finalize("report", OUTPUT, new AbortController().signal);
}

function inputOf(body: Record<string, unknown>): Record<string, unknown>[] {
  return body.input as Record<string, unknown>[];
}

function breakpoints(body: Record<string, unknown>): number {
  return JSON.stringify(body).split('"prompt_cache_breakpoint"').length - 1;
}

describe("openai prompt cache", () => {
  test("default endpoint, GPT-5.6 and later: every request, the final answer included, marks the end of the system message as a cache breakpoint and carries no prompt cache key", async () => {
    answers.push(responsesToolCall(), responsesText("done", 1536), responsesText('{"n":1}', 1792));

    const session = client("gpt-6.2-sol").start(INPUT);

    expect(await session.runTools(hooks([]), new AbortController().signal)).toMatchObject({ ok: true });
    expect(await session.finalize("report", OUTPUT, new AbortController().signal)).toMatchObject({ ok: true });
    expect(seen.map((request) => request.path)).toEqual(["/v1/responses", "/v1/responses", "/v1/responses"]);

    for (const { body } of seen) {
      expect(inputOf(body)[0]).toEqual({
        role: "developer",
        content: [{ type: "input_text", text: "system text", prompt_cache_breakpoint: BREAKPOINT }],
      });

      expect(breakpoints(body)).toBe(1);
      expect(body).not.toHaveProperty("prompt_cache_key");
      expect(body).not.toHaveProperty("prompt_cache_options");
      expect(body).not.toHaveProperty("prompt_cache_retention");
    }

    const [first, second, final] = seen.map((request) => inputOf(request.body));

    expect(second?.slice(0, first?.length)).toEqual(first as never);
    expect(final?.slice(0, second?.length)).toEqual(second as never);
  });

  test("default endpoint, GPT-5.6 and later: multi-part send coalesces into one user item with part-level breakpoints", async () => {
    answers.push(responsesText("done", 1536), responsesText('{"n":1}', 1792));

    const session = client("gpt-6.2-sol").start(INPUT);

    session.send?.("the diff", true);
    session.send?.("part 1");

    expect(await session.runTools(hooks([]), new AbortController().signal)).toMatchObject({ ok: true });
    expect(seen).toHaveLength(1);

    const body = seen[0]?.body ?? {};
    const items = inputOf(body);

    expect(items.map((item) => item.role)).toEqual(["developer", "user"]);

    expect(items[1]).toEqual({
      role: "user",
      content: [
        { type: "input_text", text: "user text", prompt_cache_breakpoint: BREAKPOINT },
        { type: "input_text", text: "the diff", prompt_cache_breakpoint: BREAKPOINT },
        { type: "input_text", text: "part 1", prompt_cache_breakpoint: BREAKPOINT },
      ],
    });
  });

  test("default endpoint, an earlier model or a name that is no gpt- name: every request of a session carries the session's id as prompt_cache_key and no breakpoint", async () => {
    for (const model of KEY_MODELS) {
      seen.length = 0;

      await oneSession(model);
      await oneSession(model);

      const keys = seen.map((request) => request.body.prompt_cache_key);

      expect(seen).toHaveLength(4);
      expect(typeof keys[0]).toBe("string");
      expect(keys[1]).toBe(keys[0]);
      expect(keys[3]).toBe(keys[2]);
      expect(keys[2]).not.toBe(keys[0]);

      for (const { body } of seen) {
        expect(breakpoints(body)).toBe(0);
        expect(inputOf(body)[0]?.content).toBe("system text");
      }
    }
  });

  test("another base URL: Chat Completions requests carry neither a prompt cache key nor a breakpoint, whatever the model", async () => {
    for (const model of [...BREAKPOINT_MODELS, ...KEY_MODELS]) {
      seen.length = 0;

      await oneSession(model, "base_url");

      expect(seen.map((request) => request.path)).toEqual(["/v1/chat/completions", "/v1/chat/completions"]);

      for (const { body } of seen) {
        expect(body).not.toHaveProperty("prompt_cache_key");
        expect(breakpoints(body)).toBe(0);
        expect((body.messages as Record<string, unknown>[])[0]?.content).toBe("system text");
      }
    }
  });

  test("the adapter names a breakpoint marker and a session identity only on the default endpoint, one of the two by the model", () => {
    const adapter = new OpenAiAdapter();

    for (const model of BREAKPOINT_MODELS) {
      expect(adapter.cacheMarker(settings(model))).toEqual({ openai: { promptCacheBreakpoint: BREAKPOINT } });
      expect(adapter.sessionIdentity("id-1", settings(model))).toBeUndefined();
    }

    for (const model of KEY_MODELS) {
      expect(adapter.cacheMarker(settings(model))).toBeUndefined();

      expect(adapter.sessionIdentity("id-1", settings(model))).toEqual({
        headers: {},
        providerOptions: { openai: { promptCacheKey: "id-1" } },
      });
    }

    for (const model of [...BREAKPOINT_MODELS, ...KEY_MODELS]) {
      expect(adapter.cacheMarker(settings(model, "base_url"))).toBeUndefined();
      expect(adapter.sessionIdentity("id-1", settings(model, "base_url"))).toBeUndefined();
    }
  });

  test("a base URL that is the adapter's own endpoint counts as no base URL", () => {
    const adapter = new OpenAiAdapter();

    for (const baseUrl of ["https://api.openai.com/v1", "https://api.openai.com/v1/"]) {
      const own = { ...settings("gpt-5.5"), baseUrl };

      expect(adapter.formatOnEveryCall(own)).toBe(true);

      expect(adapter.sessionIdentity("id-1", own)).toEqual({
        headers: {},
        providerOptions: { openai: { promptCacheKey: "id-1" } },
      });

      expect(adapter.cacheMarker({ ...own, model: "gpt-6.2-sol" })).toEqual({
        openai: { promptCacheBreakpoint: BREAKPOINT },
      });
    }
  });

  test("a base URL equal to another endpoint the adapter was made with stays another server", () => {
    const adapter = new OpenAiAdapter(url());
    const proxy = { ...settings("gpt-5.5"), baseUrl: url() };

    expect(adapter.formatOnEveryCall(proxy)).toBe(false);
    expect(adapter.sessionIdentity("id-1", proxy)).toBeUndefined();
    expect(adapter.cacheMarker({ ...proxy, model: "gpt-6.2-sol" })).toBeUndefined();
  });

  test("a call without settings, the earlier one-argument form, carries nothing", () => {
    expect(new OpenAiAdapter().sessionIdentity("id-1")).toBeUndefined();
  });

  test("Chat Completions: the cached tokens a server reports reach the usage of the tool steps and of the final answer as cache read tokens", async () => {
    answers.push(
      chatToolCall(undefined),
      chatAnswer({ content: "done" }, "stop", 1024),
      chatAnswer({ content: '{"n":1}' }, "stop", 1920),
    );

    const usage: CallUsage[] = [];
    const session = client("local-model", "base_url").start(INPUT);

    expect(await session.runTools(hooks(usage), new AbortController().signal)).toMatchObject({ ok: true });
    expect(await session.closingAnswer(OUTPUT)).toBeUndefined();

    const final = await session.finalize("report", OUTPUT, new AbortController().signal);

    expect(usage.map((call) => call.cacheReadTokens)).toEqual([0, 1024]);
    expect(final).toMatchObject({ ok: true, value: { n: 1 } });

    expect(final.usage).toEqual([
      { inputTokens: 2000, outputTokens: 10, cacheReadTokens: 1920, cacheWriteTokens: undefined },
    ]);
  });
});
