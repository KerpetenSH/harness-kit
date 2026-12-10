import { describe, expect, test } from "bun:test";
import type { ConversationTranscript, LlmAdapter } from "../../src/index.ts";
import { capturingLogger, limits, log, mockClient, noRun, promptText } from "../harness-kit-utils.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";
import { TestHarness } from "./TestHarness.ts";
import { WaitingChatHarness } from "./WaitingChatHarness.ts";

const read = (path: string) => ({ name: "read_file", input: { path } });

const SUMMARY = ["## Done", "Read a.ts.", "## Found out", "It has one line.", "## Ruled out", "", "## Open", ""].join(
  "\n",
);

function turn(limitOverrides = {}) {
  return { limits: limits(limitOverrides), run: noRun() };
}

function opened(mock: ReturnType<typeof mockClient>, extra: { contextWindow?: number } = {}) {
  return new ChatTestHarness().open("demo", { llm: mock.client, now: () => 0, log, ...extra });
}

describe("a conversation", () => {
  test("every message is answered in the one session, which keeps the turns before it", async () => {
    const mock = mockClient([{ toolCalls: [read("a.ts")] }, { text: "It has one line." }, { text: "Yes, one." }]);
    const chat = opened(mock);

    expect(chat.turns).toBe(0);
    expect(chat.transcript()).toBeUndefined();

    const first = await chat.send("What is in a.ts?", turn());

    expect(first).toMatchObject({
      value: "It has one line.",
      partialReason: undefined,
      toolCalls: 1,
      steps: 2,
      assignments: [],
    });

    const second = await chat.send("Are you sure?", turn());

    expect(second).toMatchObject({ value: "Yes, one.", partialReason: undefined, toolCalls: 0, steps: 1 });
    expect(second.totals.calls).toBe(1);
    expect(chat.turns).toBe(2);
    expect(mock.calls.length).toBe(3);

    const last = promptText(mock.calls[2]);

    for (const kept of ["project: demo", "What is in a.ts?", "1: x", "It has one line.", "Are you sure?"]) {
      expect(last).toContain(kept);
    }

    expect(promptText(mock.calls[0])).not.toContain("Are you sure?");
  });

  test("a transcript is JSON that a later conversation goes on from", async () => {
    const mock = mockClient([{ toolCalls: [read("a.ts")] }, { text: "It has one line." }]);
    const chat = opened(mock);

    await chat.send("What is in a.ts?", turn());

    const saved = JSON.parse(JSON.stringify(chat.transcript())) as ConversationTranscript;

    expect(saved).toMatchObject({ harness: "chat", turns: 1, session: { kind: "ai-sdk" } });

    const later = mockClient([{ text: "Nothing else." }]);

    const resumed = new ChatTestHarness().open("another project", {
      llm: later.client,
      now: () => 0,
      log,
      transcript: saved,
    });

    expect(resumed.turns).toBe(1);
    expect(resumed.transcript()).toEqual(saved);

    const answer = await resumed.send("Anything else?", turn());

    expect(answer.value).toBe("Nothing else.");
    expect(resumed.turns).toBe(2);

    const sent = promptText(later.calls[0]);

    for (const kept of ["project: demo", "What is in a.ts?", "1: x", "It has one line.", "Anything else?"]) {
      expect(sent).toContain(kept);
    }

    expect(sent).not.toContain("another project");
    expect(resumed.transcript()).toMatchObject({ harness: "chat", turns: 2 });
  });

  test("a transcript of another harness, of another kind of session or with a broken state is refused", async () => {
    const mock = mockClient([{ text: "hello" }]);
    const base = { llm: mock.client, now: () => 0, log };
    const session = { kind: "ai-sdk", state: { messages: [{ role: "user", content: "hi" }], stableEnd: 0 } };

    expect(() =>
      new TestHarness().open("request", { ...base, transcript: { harness: "chat", turns: 1, session } }),
    ).toThrow("the transcript is of a conversation with the harness chat, not with test");

    const foreign = new ChatTestHarness().open("demo", {
      ...base,
      transcript: { harness: "chat", turns: 1, session: { kind: "other", state: {} } },
    });

    await expect(foreign.send("hello", turn())).rejects.toThrow(
      'the session record is of the kind "other", not "ai-sdk"; a session goes on only from a record its own adapter wrote',
    );

    const broken = new ChatTestHarness().open("demo", {
      ...base,
      transcript: { harness: "chat", turns: 1, session: { kind: "ai-sdk", state: { messages: [], stableEnd: 0 } } },
    });

    await expect(broken.send("hello", turn())).rejects.toThrow("the session record cannot be read");
    expect(mock.calls.length).toBe(0);
  });

  test("each turn has its own limits, and a turn a limit cut is closed by a reply the next turn sees", async () => {
    const mock = mockClient([
      { toolCalls: [read("a.ts"), read("b.ts")] },
      { text: "I only got to a.ts." },
      { toolCalls: [read("b.ts")] },
      { text: "Now b.ts too." },
    ]);

    const chat = opened(mock);
    const first = await chat.send("Read both files.", turn({ maxToolCalls: 1 }));

    expect(first).toMatchObject({ value: "I only got to a.ts.", partialReason: "tool_call_budget", toolCalls: 1 });
    expect(mock.calls[1]?.toolChoice).toEqual({ type: "none" });

    const second = await chat.send("Go on.", turn({ maxToolCalls: 1 }));

    expect(second).toMatchObject({ value: "Now b.ts too.", partialReason: undefined, toolCalls: 1 });
    expect(promptText(mock.calls[2])).toContain("I only got to a.ts.");
  });

  test("a session that is full after a turn is compacted before the next message is sent", async () => {
    const mock = mockClient([
      [{ text: "It has one line." }, { input: 900, output: 10 }],
      [{ text: SUMMARY }, { input: 910, output: 30 }],
      [{ text: "Yes, one." }, { input: 200, output: 5 }],
    ]);

    const captured = capturingLogger();

    const chat = new ChatTestHarness().open("demo", {
      llm: mock.client,
      now: () => 0,
      log: captured.log,
      contextWindow: 1000,
    });

    const first = await chat.send("What is in a.ts?", turn());

    expect(first.compactions).toBe(0);

    const second = await chat.send("Are you sure?", turn());

    expect(second).toMatchObject({ value: "Yes, one.", compactions: 1, partialReason: undefined, steps: 1 });
    expect(second.usage.map((call) => call.inputTokens)).toEqual([910, 200]);
    expect(mock.calls.length).toBe(3);

    const sent = promptText(mock.calls[2]);

    expect(sent).toContain("This checkpoint takes its place.");
    expect(sent).toContain("Read a.ts.");
    expect(sent).toContain("Are you sure?");
    expect(sent).toContain("project: demo");

    expect(captured.lines.find((line) => line.message === "session compacted")?.fields).toMatchObject({
      harness: "chat",
      compactions: 1,
      cause: "size",
    });
  });

  test("a turn that was cancelled leaves a conversation the next message goes on in", async () => {
    const mock = mockClient([{ wait: true }, { text: "Here now." }]);
    const chat = opened(mock);
    const controller = new AbortController();

    setTimeout(() => controller.abort(), 20);

    const first = await chat.send("Think for a long time.", { ...turn(), signal: controller.signal });

    expect(first).toMatchObject({ value: undefined, partialReason: "cancelled" });

    const second = await chat.send("Never mind, just say hi.", turn());

    expect(second).toMatchObject({ value: "Here now.", partialReason: undefined });
    expect(chat.turns).toBe(2);
    expect(mock.calls.length).toBe(2);
    expect(promptText(mock.calls[1])).toContain("Think for a long time.");
    expect(promptText(mock.calls[1])).toContain("Never mind, just say hi.");
  });

  test("a turn cancelled inside a tool call keeps the call and its result for the next turn", async () => {
    const mock = mockClient([{ toolCalls: [{ name: "waiting", input: {} }] }, { text: "Stopped it." }]);
    const chat = new WaitingChatHarness().open("demo", { llm: mock.client, now: () => 0, log });
    const controller = new AbortController();

    setTimeout(() => controller.abort(), 20);

    const first = await chat.send("Wait for it.", { ...turn(), signal: controller.signal });

    expect(first).toMatchObject({ value: undefined, partialReason: "cancelled", toolCalls: 1 });

    const second = await chat.send("What happened?", turn());

    expect(second.value).toBe("Stopped it.");

    const sent = promptText(mock.calls[1]);

    expect(sent).toContain('"toolName":"waiting"');
    expect(sent).toContain("the run was cancelled while waiting was running; it may have done part of its work");
    expect(sent).not.toContain("not run");
    expect(sent).toContain("What happened?");
  });

  test("one message is answered at a time", async () => {
    const mock = mockClient([{ text: "first" }, { text: "second" }]);
    const chat = opened(mock);
    const first = chat.send("one", turn());

    await expect(chat.send("two", turn())).rejects.toThrow(
      "the conversation with the harness chat is answering a message; send the next one when that reply is there",
    );

    expect((await first).value).toBe("first");
    expect((await chat.send("two", turn())).value).toBe("second");
  });

  test("a session that cannot take a message after its start is refused before the first model call", async () => {
    const asked = { calls: 0 };

    const bare: LlmAdapter = {
      provider: "none",
      model: "bare",
      start: () => ({
        runTools: async () => {
          asked.calls++;

          return { ok: true, steps: 1 };
        },
        closingAnswer: async () => undefined,
        finalize: async () => ({ ok: false, kind: "model_error", error: "unused", usage: [] }),
      }),
    };

    const chat = new ChatTestHarness().open("demo", { llm: bare, now: () => 0, log });

    await expect(chat.send("hello", turn())).rejects.toThrow(
      "the session of the model client none/bare has no send, summarize, restart, recent; a conversation needs them, and a session that wraps another must forward them",
    );

    expect(asked.calls).toBe(0);
  });
});
