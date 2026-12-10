import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { AiSdkAdapter } from "../../src/ai-sdk/index.ts";
import type { LlmToolCall, SessionRecord, ToolPhaseHooks } from "../../src/index.ts";
import { promptText, scriptedModel } from "../harness-kit-utils.ts";

const READ = {
  name: "read_file",
  description: "read a file",
  input: z.object({ path: z.string() }),
  uses: [],
};

const INPUT = { instructions: "help the user", context: "the project", tools: [READ] };

const signal = () => new AbortController().signal;

function client(script: Parameters<typeof scriptedModel>[0]) {
  const scripted = scriptedModel(script);

  return {
    ...scripted,
    client: new AiSdkAdapter({ model: scripted.model, provider: "anthropic", modelId: "m", maxRetries: 0 }),
  };
}

function hooks(onText?: (delta: string) => void): { readonly hooks: ToolPhaseHooks; readonly ran: LlmToolCall[] } {
  const ran: LlmToolCall[] = [];

  return {
    ran,
    hooks: {
      runTool: async (call) => {
        ran.push(call);

        return { ...call, output: { content: "1: x" }, isError: false };
      },
      onRefusedCall: () => {},
      onCutOffCall: () => {},
      shouldStop: () => false,
      onUsage: () => {},
      ...(onText === undefined ? {} : { onText }),
    },
  };
}

describe("a session for a conversation", () => {
  test("a tool phase with a text listener reads every call from a stream and gives the same outcome", async () => {
    const script = [
      { toolCalls: [{ name: "read_file", input: { path: "a.ts" } }], text: "Let me look." },
      { text: "One line." },
    ];

    const plain = client(script);
    const streamed = client(script);
    const pieces: string[] = [];
    const quiet = hooks();
    const loud = hooks((delta) => pieces.push(delta));

    const first = await plain.client.start(INPUT).runTools(quiet.hooks, signal());
    const second = await streamed.client.start(INPUT).runTools(loud.hooks, signal());

    expect(first).toEqual({ ok: true, steps: 2, text: "One line." });
    expect(second).toEqual(first);
    expect(plain.streams.count).toBe(0);
    expect(streamed.streams.count).toBe(2);
    expect(pieces).toEqual(["Let ", "me ", "look.", "One ", "line."]);
    expect(loud.ran.map((call) => call.input)).toEqual([{ path: "a.ts" }]);

    expect(promptText(streamed.calls[1]).replace(/call-\d+/g, "call")).toEqual(
      promptText(plain.calls[1]).replace(/call-\d+/g, "call"),
    );
  });

  test("the outcome has no text when the last step called a tool", async () => {
    const { client: c } = client([{ toolCalls: [{ name: "read_file", input: { path: "a.ts" } }], text: "Looking." }]);
    const stopping = hooks();

    const outcome = await c.start(INPUT).runTools({ ...stopping.hooks, shouldStop: () => true }, signal());

    expect(outcome).toEqual({ ok: true, steps: 1 });
  });

  test("reply asks for text without a tool call and adds the request and the reply to the session", async () => {
    const { client: c, calls } = client([{ text: "Here is my reply." }, { text: "And more." }]);
    const session = c.start(INPUT);
    const pieces: string[] = [];

    const reply = await session.reply?.("Reply now.", signal(), (delta) => pieces.push(delta));

    expect(reply).toMatchObject({ ok: true, text: "Here is my reply.", usage: { inputTokens: 100, outputTokens: 10 } });
    expect(calls[0]?.toolChoice).toEqual({ type: "none" });
    expect(pieces).toEqual(["Here ", "is ", "my ", "reply."]);

    await session.runTools(hooks().hooks, signal());

    expect(promptText(calls[1])).toContain("Reply now.");
    expect(promptText(calls[1])).toContain("Here is my reply.");
  });

  test("a reply without text or one that fails is a failure and leaves the session as it was", async () => {
    const { client: c, calls } = client([{ text: " " }, { error: new Error("down") }, { text: "done" }]);
    const session = c.start(INPUT);

    expect(await session.reply?.("Reply now.", signal())).toMatchObject({
      ok: false,
      kind: "model_error",
      error: "the model wrote no reply",
    });

    expect(await session.reply?.("Reply now.", signal())).toMatchObject({
      ok: false,
      kind: "model_error",
      error: "down",
    });

    await session.runTools(hooks().hooks, signal());

    expect(promptText(calls[2])).not.toContain("Reply now.");
  });

  test("a record is JSON, and a session started with it holds the same messages", async () => {
    const first = client([{ toolCalls: [{ name: "read_file", input: { path: "a.ts" } }] }, { text: "One line." }]);
    const session = first.client.start(INPUT);

    session.send?.("What is in a.ts?");

    await session.runTools(hooks().hooks, signal());

    const record = JSON.parse(JSON.stringify(session.record?.())) as SessionRecord;

    expect(record.kind).toBe("ai-sdk");

    const later = client([{ text: "Still one line." }]);
    const resumed = later.client.start({ ...INPUT, context: "another project", record });

    expect(resumed.record?.()).toEqual(record);

    resumed.send?.("And now?");

    await resumed.runTools(hooks().hooks, signal());

    const sent = promptText(later.calls[0]);

    for (const kept of ["the project", "What is in a.ts?", "1: x", "One line.", "And now?"]) {
      expect(sent).toContain(kept);
    }

    expect(sent).not.toContain("another project");
  });

  test("a record of another kind, with a broken state or with a stable start past its end is refused", () => {
    const { client: c } = client([]);
    const message = { role: "user", content: "hi" };

    expect(() => c.start({ ...INPUT, record: { kind: "other", state: {} } })).toThrow(
      'the session record is of the kind "other", not "ai-sdk"',
    );

    expect(() => c.start({ ...INPUT, record: { kind: "ai-sdk", state: { messages: "none" } } })).toThrow(
      "the session record cannot be read",
    );

    expect(() =>
      c.start({ ...INPUT, record: { kind: "ai-sdk", state: { messages: [message], stableEnd: 1 } } }),
    ).toThrow("the session record cannot be read: its stable start lies after its last message");
  });
});
