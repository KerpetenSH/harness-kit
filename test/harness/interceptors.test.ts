import { describe, expect, test } from "bun:test";
import {
  type HarnessOptions,
  type LlmToolCall,
  type LlmToolResult,
  Notebook,
  offTheClock,
  type ToolInterceptor,
} from "../../src/index.ts";
import {
  bodies,
  capturingLogger,
  limits,
  log,
  mockClient,
  noRun,
  promptText,
  resetRecords,
} from "../harness-kit-utils.ts";
import { addInput } from "../schemas/fake-schema.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";
import { TestHarness } from "./TestHarness.ts";

const read = (path: string) => ({ name: "read_file", input: { path } });

const DENIED = "reading a secret is blocked by the safety interceptor";

function pathOf(call: LlmToolCall): string {
  return (call.input as { path: string }).path;
}

function watching(name: string, seen: string[]): ToolInterceptor {
  return {
    name,
    before: (call) => {
      seen.push(`${name} before ${JSON.stringify(call.input)}`);

      return { allow: true };
    },
    after: (call, result) => {
      seen.push(`${name} after ${JSON.stringify(call.input)} ${JSON.stringify(result.output)}`);

      return result;
    },
  };
}

function safety(): ToolInterceptor {
  return { name: "safety", before: (call) => (pathOf(call).includes("secret") ? { deny: DENIED } : { allow: true }) };
}

function options(mock: ReturnType<typeof mockClient>, interceptors: readonly ToolInterceptor[]): HarnessOptions {
  return { llm: mock.client, run: noRun(), limits: limits(), now: () => 0, log, interceptors };
}

describe("the interceptors of a run", () => {
  test("run in order, and the first deny ends the call: the tool does not run and the model reads the deny text", async () => {
    resetRecords();

    const mock = mockClient([{ toolCalls: [read("secret.txt"), read("a.ts")] }, { text: "One was blocked." }]);
    const seen: string[] = [];
    const ended: LlmToolResult[] = [];
    const captured = capturingLogger();

    const run = await new ChatTestHarness().runText("demo", {
      ...options(mock, [watching("first", seen), safety(), watching("last", seen)]),
      log: captured.log,
      events: { onToolEnd: (_call, result) => ended.push(result) },
    });

    expect(run).toMatchObject({ value: "One was blocked.", toolCalls: 2, partialReason: undefined });
    expect(bodies).toEqual([{ name: "read_file", input: { path: "a.ts" } }]);

    expect(seen).toEqual([
      'first before {"path":"secret.txt"}',
      'first before {"path":"a.ts"}',
      'last before {"path":"a.ts"}',
      'first after {"path":"a.ts"} {"content":"1: x"}',
      'last after {"path":"a.ts"} {"content":"1: x"}',
    ]);

    expect(ended.map((result) => [result.output, result.isError])).toEqual([
      [DENIED, true],
      [{ content: "1: x" }, false],
    ]);

    expect(promptText(mock.calls[1])).toContain(DENIED);

    expect(captured.lines.filter((line) => line.message === "tool call denied")).toEqual([
      {
        level: "warn",
        message: "tool call denied",
        fields: { harness: "chat", tool: "read_file", input: "path=secret.txt", interceptor: "safety", calls: 1 },
      },
    ]);
  });

  test("a rewritten input is what the next interceptor and the tool get, and it is checked against the tool's schema", async () => {
    resetRecords();

    const mock = mockClient([{ toolCalls: [read("a.ts"), read("broken")] }, { text: "done" }]);
    const seen: string[] = [];
    const captured = capturingLogger();

    const rooted: ToolInterceptor = {
      name: "rooted",
      before: (call) => ({ rewrite: { path: pathOf(call) === "broken" ? 5 : `/repo/${pathOf(call)}` } }),
    };

    const run = await new ChatTestHarness().runText("demo", {
      ...options(mock, [rooted, watching("last", seen)]),
      log: captured.log,
    });

    expect(run.toolCalls).toBe(2);
    expect(bodies).toEqual([{ name: "read_file", input: { path: "/repo/a.ts" } }]);
    expect(seen[0]).toBe('last before {"path":"/repo/a.ts"}');
    expect(promptText(mock.calls[1])).toContain("invalid input for read_file: ");

    expect(captured.lines.filter((line) => line.message === "tool call").map((line) => line.fields)).toEqual([
      { harness: "chat", tool: "read_file", input: "path=a.ts", ok: true, calls: 1, rewritten_by: "rooted" },
      { harness: "chat", tool: "read_file", input: "path=broken", ok: false, calls: 2, rewritten_by: "rooted" },
    ]);
  });

  test("after changes what the model and the listeners are sent, each one on what the one before gave", async () => {
    const mock = mockClient([{ toolCalls: [read("a.ts")] }, { text: "done" }]);
    const ended: LlmToolResult[] = [];
    const started: string[] = [];

    const redact: ToolInterceptor = {
      name: "redact",
      after: async (_call, result) => ({ ...result, output: JSON.stringify(result.output).replace("x", "[redacted]") }),
    };

    const mark: ToolInterceptor = {
      name: "mark",
      after: (_call, result) => ({ ...result, id: "other", name: "other", output: `checked ${String(result.output)}` }),
    };

    await new ChatTestHarness().runText("demo", {
      ...options(mock, [redact, mark]),
      events: { onToolStart: (call) => started.push(call.id), onToolEnd: (_call, result) => ended.push(result) },
    });

    expect(started.length).toBe(1);
    expect(started[0]).not.toBe("");
    expect(started[0]).not.toBe("other");

    expect(ended).toEqual([
      { id: started[0] ?? "", name: "read_file", output: 'checked {"content":"1: [redacted]"}', isError: false },
    ]);

    expect(promptText(mock.calls[1])).toContain("1: [redacted]");
  });

  test("a wait inside offTheClock is not taken from the deadline, a wait on the clock is", async () => {
    const waiting = (wait: () => Promise<void>): ToolInterceptor => ({
      name: "approval",
      before: async () => {
        await wait();

        return { allow: true };
      },
    });

    const timed = async (interceptor: ToolInterceptor) => {
      const mock = mockClient([{ toolCalls: [read("a.ts")] }, { text: "done" }]);
      const captured = capturingLogger();
      const start = Date.now();

      const run = await new ChatTestHarness().runText("demo", {
        llm: mock.client,
        run: noRun(),
        limits: limits({ stepDeadline: start + 80, finalizeDeadline: start + 60_000 }),
        now: Date.now,
        log: captured.log,
        interceptors: [interceptor],
      });

      return { run, warnings: captured.lines.filter((line) => line.level === "warn").map((line) => line.message) };
    };

    const off = await timed(waiting(() => offTheClock(() => Bun.sleep(220))));

    expect(off.run).toMatchObject({ value: "done", partialReason: undefined, toolCalls: 1 });
    expect(off.warnings).toEqual([]);

    resetRecords();

    const on = await timed(waiting(() => Bun.sleep(220)));

    expect(on.run.partialReason).toBe("time_budget");
    expect(on.warnings).toContain("tool call timed out");

    await Bun.sleep(300);

    expect(bodies).toEqual([]);
  });

  test("an interceptor that throws, gives no verdict or has no name ends the run with an error that names it", async () => {
    const failing = (interceptor: ToolInterceptor) => {
      const mock = mockClient([{ toolCalls: [read("a.ts")] }, { text: "done" }]);

      return new ChatTestHarness().runText("demo", options(mock, [interceptor]));
    };

    const boom: ToolInterceptor = {
      name: "boom",
      before: () => {
        throw new Error("the audit log is gone");
      },
    };

    await expect(failing(boom)).rejects.toThrow("the audit log is gone");

    await expect(failing({ name: "silent", before: () => undefined as never })).rejects.toThrow(
      "the interceptor silent gave no verdict on a call of read_file; before returns { allow: true }, { deny: text } or { rewrite: input }",
    );

    await expect(failing({ name: "empty", after: () => undefined as never })).rejects.toThrow(
      "the interceptor empty gave no result for a call of read_file; after returns the result it got or one with another output",
    );

    await expect(failing({ name: "both", before: () => ({ allow: true, deny: "no" }) as never })).rejects.toThrow(
      "the interceptor both gave no verdict on a call of read_file; ",
    );

    await expect(failing({ name: "number", before: () => ({ deny: 5 }) as never })).rejects.toThrow(
      "the interceptor number gave no verdict on a call of read_file; ",
    );

    await expect(failing({ name: " " })).rejects.toThrow("the interceptor at entry 1 has no name");

    const mock = mockClient([{ text: "done" }]);

    await expect(
      new ChatTestHarness().runText("demo", { ...options(mock, []), interceptors: null as never }),
    ).rejects.toThrow("the interceptors of a run are a list of interceptors");
  });

  test("stand around the calls of run, runWithNotes and a conversation, and leave the notebook's own tools alone", async () => {
    resetRecords();

    const finals = mockClient([{ toolCalls: [read("secret.txt")] }, { text: "done" }, { text: '{"n":4}' }]);
    const answered = await new TestHarness().run("request", options(finals, [safety()]));

    expect(answered).toMatchObject({ value: { n: 4 }, toolCalls: 1 });

    const seen: string[] = [];
    const notebook = new Notebook({ entry: addInput, holds: "one number" });

    const noted = mockClient([
      { toolCalls: [read("secret.txt"), { name: "write_note", input: { key: "first", value: { n: 1 } } }] },
      { text: "done" },
    ]);

    const written = await new TestHarness().runWithNotes(
      "request",
      options(noted, [watching("first", seen), safety()]),
      notebook,
    );

    expect(written.value).toEqual([{ n: 1 }]);
    expect(seen).toEqual(['first before {"path":"secret.txt"}']);

    const chatted = mockClient([{ toolCalls: [read("secret.txt")] }, { text: "It was blocked." }]);

    const chat = new ChatTestHarness().open("demo", {
      llm: chatted.client,
      now: () => 0,
      log,
      interceptors: [safety()],
    });

    const turn = await chat.send("Read the secret.", { limits: limits(), run: noRun(), interceptors: [] } as never);

    expect(turn).toMatchObject({ value: "It was blocked.", toolCalls: 1 });
    expect(promptText(chatted.calls[1])).toContain(DENIED);
    expect(bodies).toEqual([]);
  });
});
