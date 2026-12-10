import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { z } from "zod";
import { AiSdkAdapter, ChatGptAdapter, ChatGptError } from "../../src/ai-sdk/index.ts";
import type { ToolPhaseHooks } from "../../src/index.ts";

const TOKEN = "fake-access-token-for-tests-1";

const LIMIT = "subscription_sharing_usage_limit_exceeded";

const INPUT = {
  instructions: "system text",
  context: "user text",
  tools: [{ name: "read_file", description: "read a file", input: z.object({ path: z.string() }), uses: [] }],
};

const OUTPUT = z.strictObject({ n: z.int() });

const WITH_OUTPUT = { ...INPUT, output: OUTPUT };

const UNSUPPORTED = [
  "background",
  "conversation",
  "max_output_tokens",
  "max_tool_calls",
  "metadata",
  "moderation",
  "multi_agent",
  "prompt",
  "prompt_cache_retention",
  "safety_identifier",
  "temperature",
  "top_logprobs",
  "top_p",
  "truncation",
  "user",
  "previous_response_id",
];

const ENCRYPTED = "fake-encrypted-reasoning-1";

const seen: { headers: Record<string, string>; body: Record<string, unknown> }[] = [];

const answers: Response[][] = [];

let server: ReturnType<typeof Bun.serve>;

let tokenCalls = 0;

const globals = globalThis as Record<string, unknown>;

const warnings = globals.AI_SDK_LOG_WARNINGS;

function sse(events: readonly Record<string, unknown>[]): Response {
  const text = events.map((event, index) => {
    const data = { sequence_number: index, ...event };

    return `event: ${String(event.type)}\ndata: ${JSON.stringify(data)}\n\n`;
  });

  return new Response(text.join(""), { headers: { "Content-Type": "text/event-stream" } });
}

function created(): Record<string, unknown> {
  return { type: "response.created", response: { id: "resp_1", created_at: 1, model: "m", service_tier: null } };
}

function completed(): Record<string, unknown> {
  return {
    type: "response.completed",
    response: {
      incomplete_details: null,
      usage: {
        input_tokens: 7,
        output_tokens: 3,
        input_tokens_details: { cached_tokens: 0 },
        output_tokens_details: { reasoning_tokens: 0 },
      },
    },
  };
}

function textEvents(text: string, terminal: Record<string, unknown> | null = completed()) {
  const item = { type: "message", id: "msg_1", role: "assistant", status: "completed" };

  return [
    created(),
    { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
    { type: "response.output_text.delta", item_id: "msg_1", output_index: 0, content_index: 0, delta: text },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: { ...item, content: [{ type: "output_text", text, annotations: [] }] },
    },
    ...(terminal === null ? [] : [terminal]),
  ];
}

function toolCallEvents() {
  const call = { type: "function_call", id: "fc_1", call_id: "call_1", name: "read_file", namespace: "tools" };
  const reasoning = { type: "reasoning", id: "rs_1", summary: [] };

  return [
    created(),
    { type: "response.output_item.added", output_index: 0, item: { ...reasoning, encrypted_content: null } },
    { type: "response.output_item.done", output_index: 0, item: { ...reasoning, encrypted_content: ENCRYPTED } },
    { type: "response.output_item.added", output_index: 1, item: { ...call, arguments: "" } },
    { type: "response.function_call_arguments.delta", item_id: "fc_1", output_index: 1, delta: '{"path":"a.ts"}' },
    {
      type: "response.output_item.done",
      output_index: 1,
      item: { ...call, arguments: '{"path":"a.ts"}', status: "completed" },
    },
    completed(),
  ];
}

function withoutTurn(body: Record<string, unknown>): Record<string, unknown> {
  const { input: _input, tool_choice: _toolChoice, ...rest } = body;

  return rest;
}

function failed(code: string): Record<string, unknown> {
  return {
    type: "response.failed",
    response: { error: { code, message: "plan limit reached" }, incomplete_details: null },
  };
}

function script(...responses: Response[]): void {
  answers.push(responses);
}

function hooks(calls: { n: number } = { n: 0 }): ToolPhaseHooks {
  return {
    runTool: async (call) => {
      calls.n++;

      return { id: call.id, name: call.name, output: "file text", isError: false };
    },
    shouldStop: () => false,
    onUsage: () => {},
    onRefusedCall: () => {},
    onCutOffCall: () => {},
  };
}

function adapter(token: () => Promise<string> = async () => TOKEN): ChatGptAdapter {
  return new ChatGptAdapter({
    token: async () => {
      tokenCalls++;

      return token();
    },
    baseUrl: `http://127.0.0.1:${server.port}/v1`,
  });
}

function client(chatgpt: ChatGptAdapter, maxRetries = 0) {
  return AiSdkAdapter.fromSettings(
    { provider: "chatgpt", model: "gpt-6.1-sol", apiKey: "", zdr: false, maxOutputTokens: 500, maxRetries },
    chatgpt,
  );
}

const signal = () => new AbortController().signal;

beforeAll(() => {
  globals.AI_SDK_LOG_WARNINGS = false;

  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url);
      const headers = Object.fromEntries(request.headers.entries());

      if (url.pathname === "/v1/models") {
        seen.push({ headers, body: {} });

        return Response.json({
          models: [
            { slug: "plan-model", display_name: "Plan Model", visibility: "list" },
            { slug: "hidden-model", display_name: "Hidden", visibility: "hide" },
          ],
        });
      }

      seen.push({ headers, body: (await request.json()) as Record<string, unknown> });

      const next = answers.shift()?.shift();

      return next ?? Response.json({ error: { message: "no scripted answer" } }, { status: 500 });
    },
  });
});

afterAll(() => {
  server.stop(true);
  globals.AI_SDK_LOG_WARNINGS = warnings;
});

beforeEach(() => {
  seen.length = 0;
  answers.length = 0;
  tokenCalls = 0;
});

describe("ChatGptAdapter", () => {
  test("a tool phase with a text listener gets the text of the stream the adapter reads anyway", async () => {
    script(sse(toolCallEvents()));
    script(sse(textEvents("looked")));

    const pieces: string[] = [];
    const session = client(adapter()).start(INPUT);
    const tools = await session.runTools({ ...hooks(), onText: (delta) => pieces.push(delta) }, signal());

    expect(tools).toEqual({ ok: true, steps: 2, text: "looked" });
    expect(pieces).toEqual(["looked"]);
    expect(seen).toHaveLength(2);
    expect(seen.every((request) => request.body.stream === true)).toBe(true);
  });

  test("every request of the tool phase and of the tools-off final answer is streamed with store false", async () => {
    script(sse(toolCallEvents()));
    script(sse(textEvents("looked")));
    script(sse(textEvents('{"n":3}')));

    const session = client(adapter()).start(INPUT);
    const tools = await session.runTools(hooks(), signal());
    const final = await session.finalize("answer now", OUTPUT, signal());

    expect(tools).toEqual({ ok: true, steps: 2, text: "looked" });
    expect(final).toMatchObject({ ok: true, value: { n: 3 } });
    expect(seen).toHaveLength(3);

    for (const { body, headers } of seen) {
      expect(body.store).toBe(false);
      expect(body.stream).toBe(true);
      expect(UNSUPPORTED.filter((field) => field in body)).toEqual([]);
      expect(body.model).toBe("gpt-6.1-sol");

      expect(body.tools).toEqual([
        {
          type: "namespace",
          name: "tools",
          description: "The tools of this session.",
          tools: [expect.objectContaining({ type: "function", name: "read_file" })],
        },
      ]);

      const roles = (body.input as { role?: string }[]).map((item) => item.role);

      expect(roles).not.toContain("system");
      expect(roles[0]).toBe("developer");
      expect(headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(Object.keys(headers)).not.toContain("originator");
      expect(Object.keys(headers)).not.toContain("chatgpt-account-id");
    }

    expect(seen[0]?.body.tool_choice).toBe("auto");
    expect(seen[2]?.body.tool_choice).toBe("none");
    expect(seen[2]?.body.text).toMatchObject({ format: { type: "json_schema", strict: false } });

    const replayed = JSON.stringify(seen[1]?.body.input);

    expect(replayed).toContain('"namespace":"tools"');
    expect(replayed).toContain(ENCRYPTED);
    expect(seen[0]?.body.include).toEqual(["reasoning.encrypted_content"]);
    expect(replayed).toContain("call_1");
    expect(tokenCalls).toBe(3);
  });

  test("every request of one session carries the same id as prompt_cache_key and in the session-id and thread-id headers", async () => {
    script(sse(toolCallEvents()));
    script(sse(textEvents("looked")));
    script(sse(textEvents('{"n":3}')));

    const session = client(adapter()).start(INPUT);

    await session.runTools(hooks(), signal());
    await session.finalize("answer now", OUTPUT, signal());

    expect(seen).toHaveLength(3);

    const key = seen[0]?.body.prompt_cache_key;

    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

    for (const { body, headers } of seen) {
      expect(body.prompt_cache_key).toBe(key as string);
      expect(headers["session-id"]).toBe(key as string);
      expect(headers["thread-id"]).toBe(key as string);
    }
  });

  test("the final answer sends the same text format, tools, instructions, input prefix and prompt cache key as the tool steps", async () => {
    script(sse(toolCallEvents()));
    script(sse(textEvents('{"n":3}')));
    script(sse(textEvents('{"n":3}')));

    const session = client(adapter()).start(WITH_OUTPUT);
    const tools = await session.runTools(hooks(), signal());
    const final = await session.finalize("answer now", OUTPUT, signal());

    expect(tools).toEqual({ ok: true, steps: 2, text: '{"n":3}' });
    expect(final).toMatchObject({ ok: true, value: { n: 3 } });
    expect(seen).toHaveLength(3);

    const [first, second, last] = seen.map((request) => request.body);

    expect(last?.text).toEqual({
      format: {
        type: "json_schema",
        strict: false,
        name: "response",
        schema: expect.objectContaining({ type: "object", required: ["n"] }),
      },
    });

    for (const body of [first, second]) {
      expect(body?.text).toEqual(last?.text);
      expect(body?.tools).toEqual(last?.tools);
      expect(body?.prompt_cache_key).toBe(last?.prompt_cache_key as string);
      expect(withoutTurn(body ?? {})).toEqual(withoutTurn(last ?? {}));
    }

    const firstInput = first?.input as unknown[];
    const secondInput = second?.input as unknown[];
    const lastInput = last?.input as unknown[];

    expect(firstInput[0]).toEqual({ role: "developer", content: "system text" });
    expect(secondInput.slice(0, firstInput.length)).toEqual(firstInput);
    expect(lastInput.slice(0, secondInput.length)).toEqual(secondInput);
    expect(lastInput.length).toBe(secondInput.length + 2);
    expect(JSON.stringify(lastInput.slice(secondInput.length))).toContain("answer now");
    expect([first?.tool_choice, second?.tool_choice, last?.tool_choice]).toEqual(["auto", "auto", "none"]);
  });

  test("a tool step that ends with text that is no answer still ends the tool phase, and a bad final answer is tried again with the same request", async () => {
    script(sse(textEvents("looked around")));
    script(sse(textEvents('{"n":"three"}')));
    script(sse(textEvents("not json")));
    script(sse(textEvents('{"n":3}')));

    const session = client(adapter()).start(WITH_OUTPUT);
    const tools = await session.runTools(hooks(), signal());
    const final = await session.finalize("answer now", OUTPUT, signal());

    expect(tools).toEqual({ ok: true, steps: 1, text: "looked around" });
    expect(final).toMatchObject({ ok: true, value: { n: 3 } });
    expect(final.usage).toHaveLength(3);
    expect(seen).toHaveLength(4);

    const [step, ...attempts] = seen.map((request) => request.body);

    for (const attempt of attempts) {
      expect(attempt).toEqual(attempts[0] as Record<string, unknown>);
      expect(withoutTurn(attempt)).toEqual(withoutTurn(step ?? {}));
    }
  });

  test("three final answers that fail the schema end as invalid output", async () => {
    script(sse(textEvents('{"n":1}')));
    script(sse(textEvents("{}")));
    script(sse(textEvents("[]")));
    script(sse(textEvents('{"n":"x"}')));

    const session = client(adapter()).start(WITH_OUTPUT);

    await session.runTools(hooks(), signal());

    const final = await session.finalize("answer now", OUTPUT, signal());

    expect(final).toMatchObject({ ok: false, kind: "invalid_output" });
    expect(final.usage).toHaveLength(3);
    expect(seen).toHaveLength(4);
  });

  test("a session started without the output schema sends no format on its tool steps", async () => {
    script(sse(toolCallEvents()));
    script(sse(textEvents("looked")));
    script(sse(textEvents('{"n":3}')));

    const session = client(adapter()).start(INPUT);

    await session.runTools(hooks(), signal());
    await session.finalize("answer now", OUTPUT, signal());

    expect(seen.map((request) => "text" in request.body)).toEqual([false, false, true]);
  });

  test("the text a session ends its tool phase with is read as the final answer is read, without a final call", async () => {
    script(sse(toolCallEvents()));
    script(sse(textEvents('{"n":3}')));

    const session = client(adapter()).start(WITH_OUTPUT);

    expect(await session.runTools(hooks(), signal())).toEqual({ ok: true, steps: 2, text: '{"n":3}' });

    expect(await session.closingAnswer(OUTPUT)).toMatchObject({
      ok: true,
      value: { n: 3 },
      usage: { inputTokens: 7, outputTokens: 3, cacheReadTokens: 0 },
    });

    expect(seen).toHaveLength(2);
  });

  test("a closing text that is no JSON or does not fit the schema is no answer, with the error the final call would give", async () => {
    for (const [text, error] of [
      ["looked around", "could not parse"],
      ['{"n":"x"}', "did not match schema"],
    ]) {
      script(sse(textEvents(text ?? "")));

      const session = client(adapter()).start(WITH_OUTPUT);

      await session.runTools(hooks(), signal());

      const closing = await session.closingAnswer(OUTPUT);

      expect(closing).toMatchObject({ ok: false, usage: { inputTokens: 7, outputTokens: 3 } });
      expect(closing?.ok === false ? closing.error : "").toContain(error ?? "");
    }
  });

  test("there is no closing answer after a tool phase that stopped after a tool step or failed, or in a session that sends no format on its tool steps", async () => {
    script(sse(toolCallEvents()));

    const stopped = client(adapter()).start(WITH_OUTPUT);

    await stopped.runTools({ ...hooks(), shouldStop: () => true }, signal());

    expect(await stopped.closingAnswer(OUTPUT)).toBeUndefined();

    script(sse(textEvents('{"n":3}', null)));

    const failed = client(adapter()).start(WITH_OUTPUT);

    expect(await failed.runTools(hooks(), signal())).toMatchObject({ ok: false });
    expect(await failed.closingAnswer(OUTPUT)).toBeUndefined();

    script(sse(textEvents('{"n":3}')));

    const plain = client(adapter()).start(INPUT);

    await plain.runTools(hooks(), signal());

    expect(await plain.closingAnswer(OUTPUT)).toBeUndefined();
  });

  test("two sessions of one adapter carry different ids, and the effort still reaches the request", async () => {
    const plan = adapter();

    const effortClient = AiSdkAdapter.fromSettings(
      { provider: "chatgpt", model: "gpt-6.1-sol", apiKey: "", zdr: false, effort: "high", maxRetries: 0 },
      plan,
    );

    script(sse(textEvents("first")));
    script(sse(textEvents("second")));

    await effortClient.start(INPUT).runTools(hooks(), signal());
    await effortClient.start(INPUT).runTools(hooks(), signal());

    expect(seen).toHaveLength(2);

    const [first, second] = seen;

    expect(first?.body.prompt_cache_key).toBe(first?.headers["session-id"] as string);
    expect(second?.body.prompt_cache_key).toBe(second?.headers["session-id"] as string);
    expect(first?.body.prompt_cache_key).not.toBe(second?.body.prompt_cache_key as string);
    expect(first?.headers["thread-id"]).not.toBe(second?.headers["thread-id"] as string);

    for (const request of seen) expect(request.body.reasoning).toMatchObject({ effort: "high" });
  });

  test("a plan limit in the middle of the stream stops the adapter and no later request goes out", async () => {
    const plan = adapter();

    script(sse([...textEvents("partial", null), failed(LIMIT)]));

    const session = client(plan).start(INPUT);
    const tools = await session.runTools(hooks(), signal());

    expect(tools).toMatchObject({ ok: false, kind: "model_error" });
    expect(tools.ok ? "" : tools.error).toContain(LIMIT);
    expect(plan.failure).toBeInstanceOf(ChatGptError);
    expect(plan.failure).toMatchObject({ kind: "usage_limit", code: LIMIT });

    const final = await session.finalize("answer now", OUTPUT, signal());

    expect(final).toMatchObject({ ok: false, kind: "model_error" });
    expect(final.ok ? "" : final.error).toContain(LIMIT);
    expect(seen).toHaveLength(1);
  });

  test("a plan limit in the tools-off final answer stops the adapter", async () => {
    const plan = adapter();

    script(sse(textEvents("done")));
    script(sse([created(), failed("subscription_sharing_usage_unavailable")]));

    const session = client(plan).start(INPUT);

    await session.runTools(hooks(), signal());

    const final = await session.finalize("answer now", OUTPUT, signal());

    expect(final).toMatchObject({ ok: false, kind: "model_error" });
    expect(plan.failure).toMatchObject({ kind: "usage_unavailable" });
    expect(seen[1]?.body.stream).toBe(true);
    expect(seen[1]?.body.store).toBe(false);
  });

  test("a plan limit answered before the stream opens is not retried", async () => {
    const plan = adapter();
    const limit = Response.json({ error: { code: LIMIT, message: "limit", type: "usage" } }, { status: 429 });

    script(limit);

    const tools = await client(plan, 2).start(INPUT).runTools(hooks(), signal());

    expect(tools).toMatchObject({ ok: false, kind: "model_error" });
    expect(plan.failure).toMatchObject({ kind: "usage_limit", status: 429 });
    expect(seen).toHaveLength(1);
  });

  test("a 401 before the stream opens stops the adapter as unauthorized", async () => {
    const plan = adapter();

    script(Response.json({ detail: "not accepted" }, { status: 401 }));

    await client(plan).start(INPUT).runTools(hooks(), signal());

    expect(plan.failure).toMatchObject({ kind: "unauthorized", status: 401 });
  });

  test("a stream that ends without response.completed fails the call but does not stop the adapter", async () => {
    const plan = adapter();

    script(sse(textEvents("cut", null)));

    const tools = await client(plan).start(INPUT).runTools(hooks(), signal());

    expect(tools).toMatchObject({ ok: false, kind: "model_error" });
    expect(tools.ok ? "" : tools.error).toContain("response.completed");
    expect(plan.failure).toBeUndefined();
  });

  test("an incomplete response fails the call but does not stop the adapter", async () => {
    const plan = adapter();
    const incomplete = { type: "response.incomplete", response: { incomplete_details: { reason: "content_filter" } } };

    script(sse(textEvents("half", incomplete)));

    const tools = await client(plan).start(INPUT).runTools(hooks(), signal());

    expect(tools).toMatchObject({ ok: false, kind: "model_error" });
    expect(tools.ok ? "" : tools.error).toContain("incomplete (content_filter)");
    expect(plan.failure).toBeUndefined();
  });

  test("a token source that throws stops the adapter before any request", async () => {
    const plan = adapter(async () => {
      throw new Error("not signed in; sign in first");
    });

    const session = client(plan).start(INPUT);
    const tools = await session.runTools(hooks(), signal());
    const final = await session.finalize("answer now", OUTPUT, signal());

    expect(tools).toMatchObject({ ok: false, kind: "model_error", error: "not signed in; sign in first" });
    expect(final).toMatchObject({ ok: false, error: "not signed in; sign in first" });
    expect(plan.failure?.message).toBe("not signed in; sign in first");
    expect(seen).toHaveLength(0);
  });

  test("lists only the models meant for display, with the bearer token", async () => {
    expect(await adapter().listModels()).toEqual([{ slug: "plan-model", displayName: "Plan Model" }]);
    expect(seen[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  test("a model list that gets no headers or no full body fails after the list timeout", async () => {
    const stalled = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        if (new URL(request.url).pathname.startsWith("/headers/")) return new Promise<Response>(() => {});

        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"models":['));
          },
        });

        return new Response(body, { headers: { "Content-Type": "application/json" } });
      },
    });

    try {
      for (const path of ["headers", "body"]) {
        const lister = new ChatGptAdapter({
          token: async () => TOKEN,
          baseUrl: `http://127.0.0.1:${stalled.port}/${path}/v1`,
          modelListTimeoutMs: 200,
        });

        const error = await lister.listModels().catch((caught: unknown) => caught);

        expect(String(error)).toContain("the model list request got no answer within 0.2 s");
      }
    } finally {
      stalled.stop(true);
    }
  });

  test("a plan refusal of the model list stops the adapter and no later request goes out, another HTTP error does not", async () => {
    const paths: string[] = [];

    const refusing = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const { pathname } = new URL(request.url);

        paths.push(pathname);

        return pathname.startsWith("/refused/")
          ? Response.json({ detail: "not accepted" }, { status: 401 })
          : Response.json({ error: { message: "down" } }, { status: 503 });
      },
    });

    try {
      const refused = new ChatGptAdapter({
        token: async () => TOKEN,
        baseUrl: `http://127.0.0.1:${refusing.port}/refused/v1`,
      });

      const refusal = await refused.listModels().catch((caught: unknown) => caught);

      expect(refusal).toBeInstanceOf(ChatGptError);
      expect(refusal).toMatchObject({ kind: "unauthorized", status: 401 });
      expect(refused.failure).toBe(refusal as Error);
      expect(await refused.listModels().catch((caught: unknown) => caught)).toBe(refusal);

      const tools = await client(refused).start(INPUT).runTools(hooks(), signal());

      expect(tools).toMatchObject({ ok: false, kind: "model_error" });
      expect(tools.ok ? "" : tools.error).toContain("HTTP 401");
      expect(paths).toEqual(["/refused/v1/models"]);

      const down = new ChatGptAdapter({
        token: async () => TOKEN,
        baseUrl: `http://127.0.0.1:${refusing.port}/down/v1`,
      });

      const error = await down.listModels().catch((caught: unknown) => caught);

      expect(String(error)).toContain("the model list request failed (HTTP 503)");
      expect(down.failure).toBeUndefined();

      await down.listModels().catch(() => {});

      expect(paths.slice(1)).toEqual(["/down/v1/models", "/down/v1/models"]);
    } finally {
      refusing.stop(true);
    }
  });

  test("an error event in a stream that stays open fails the call and closes the stream", async () => {
    const plan = adapter();
    const closed = Promise.withResolvers<boolean>();
    const events = [...textEvents("partial", null), failed(LIMIT)];

    const text = events
      .map(
        (event, index) =>
          `event: ${String(event.type)}\ndata: ${JSON.stringify({ sequence_number: index, ...event })}\n\n`,
      )
      .join("");

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
      },
      cancel() {
        closed.resolve(true);
      },
    });

    script(new Response(body, { headers: { "Content-Type": "text/event-stream" } }));

    const tools = await client(plan).start(INPUT).runTools(hooks(), signal());

    expect(tools).toMatchObject({ ok: false, kind: "model_error" });
    expect(plan.failure).toMatchObject({ kind: "usage_limit", code: LIMIT });
    expect(await Promise.race([closed.promise, Bun.sleep(1000).then(() => false)])).toBe(true);
  });

  test("the chatgpt provider has no default adapter and takes no key", () => {
    expect(() =>
      AiSdkAdapter.fromSettings({ provider: "chatgpt", model: "m", apiKey: "", zdr: false, maxOutputTokens: 1 }),
    ).toThrow("ChatGptAdapter");

    expect(adapter().keyEnv).toBeUndefined();
  });

  test("ChatGptError names the code and status and classifies plan refusals", () => {
    expect(
      ChatGptError.from({ statusCode: 403, responseBody: '{"error":{"code":"chatpass_v2_scope_not_authorized"}}' }),
    ).toMatchObject({ kind: "refused", code: "chatpass_v2_scope_not_authorized", status: 403 });

    expect(ChatGptError.from({ statusCode: 500, responseBody: "{}" })).toBeUndefined();
    expect(ChatGptError.from(new Error("network down"))).toBeUndefined();
  });

  test("an SSE error event carrying a context overflow code and message surfaces both and triggers context_overflow", async () => {
    script(
      sse([
        created(),
        {
          type: "error",
          error: { code: "context_length_exceeded", message: "Your input exceeds the context window" },
        },
      ]),
    );

    const tools = await client(adapter()).start(INPUT).runTools(hooks(), signal());

    expect(tools).toMatchObject({ ok: false, kind: "context_overflow" });
    expect(tools.ok ? "" : tools.error).toContain("context_length_exceeded");
    expect(tools.ok ? "" : tools.error).toContain("Your input exceeds the context window");
  });

  test("a mid-stream server_is_overloaded error event retries and recovers when maxRetries allows it", async () => {
    const plan = adapter();

    script(
      sse([
        ...textEvents("partial", null),
        {
          type: "error",
          error: {
            type: "service_unavailable_error",
            code: "server_is_overloaded",
            message: "Our servers are currently overloaded. Please try again later.",
          },
        },
      ]),
    );

    script(sse(textEvents("recovered")));

    const session = client(plan, 1).start(INPUT);
    const tools = await session.runTools(hooks(), signal());

    expect(tools).toEqual({ ok: true, steps: 1, text: "recovered" });
    expect(seen).toHaveLength(2);
    expect(seen[0]?.body.prompt_cache_key).toBe(seen[1]?.body.prompt_cache_key as string);
    expect(seen[0]?.headers["session-id"]).toBe(seen[1]?.headers["session-id"] as string);
    expect(plan.failure).toBeUndefined();
  });

  test("a mid-stream response.failed with server_is_overloaded also retries and recovers", async () => {
    const plan = adapter();

    script(sse([...textEvents("partial", null), failed("server_is_overloaded")]));
    script(sse(textEvents("recovered")));

    const tools = await client(plan, 1).start(INPUT).runTools(hooks(), signal());

    expect(tools).toEqual({ ok: true, steps: 1, text: "recovered" });
    expect(seen).toHaveLength(2);
    expect(plan.failure).toBeUndefined();
  });

  test("non-retryable mid-stream errors (invalid_prompt, context_length_exceeded, plan limits) never retry", async () => {
    const plan = adapter();

    script(
      sse([
        ...textEvents("partial", null),
        {
          type: "error",
          error: { type: "invalid_request_error", code: "invalid_prompt", message: "Invalid prompt" },
        },
      ]),
    );

    const invalid = await client(plan, 2).start(INPUT).runTools(hooks(), signal());

    expect(invalid).toMatchObject({ ok: false, kind: "model_error" });
    expect(invalid.ok ? "" : invalid.error).toContain("invalid_prompt");
    expect(seen).toHaveLength(1);
    expect(plan.failure).toBeUndefined();

    seen.length = 0;

    script(
      sse([
        ...textEvents("partial", null),
        {
          type: "error",
          error: { code: "context_length_exceeded", message: "Your input exceeds the context window" },
        },
      ]),
    );

    const overflow = await client(plan, 2).start(INPUT).runTools(hooks(), signal());

    expect(overflow).toMatchObject({ ok: false, kind: "context_overflow" });
    expect(seen).toHaveLength(1);
    expect(plan.failure).toBeUndefined();

    seen.length = 0;
    script(sse([...textEvents("partial", null), failed(LIMIT)]));

    const refused = await client(plan, 2).start(INPUT).runTools(hooks(), signal());

    expect(refused).toMatchObject({ ok: false, kind: "model_error" });
    expect(seen).toHaveLength(1);
    expect(plan.failure).toBeInstanceOf(ChatGptError);
  });
});
