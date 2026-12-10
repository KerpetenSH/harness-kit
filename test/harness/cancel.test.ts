import { beforeEach, describe, expect, test } from "bun:test";
import { Notebook } from "../../src/index.ts";
import { capturingLogger, limits, log, mockClient, noRun, promptText } from "../harness-kit-utils.ts";
import { addInput } from "../schemas/fake-schema.ts";
import { WaitingTool } from "../tool/WaitingTool.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";
import { NotesOnlyHarness } from "./NotesOnlyHarness.ts";
import { TestHarness } from "./TestHarness.ts";
import { WaitingHarness } from "./WaitingHarness.ts";

function options(mock: ReturnType<typeof mockClient>, signal: AbortSignal) {
  return { llm: mock.client, run: noRun(), limits: limits(), now: () => 0, log, signal };
}

function cancelAfter(ms: number): AbortSignal {
  const controller = new AbortController();

  setTimeout(() => controller.abort(), ms);

  return controller.signal;
}

beforeEach(() => {
  WaitingTool.seen.length = 0;
});

describe("a run with a signal", () => {
  test("a signal that is aborted before the run makes no model call", async () => {
    const mock = mockClient([{ text: "done" }, { text: '{"n":1}' }]);
    const run = await new TestHarness().run("request", options(mock, AbortSignal.abort()));

    expect(run).toMatchObject({ value: undefined, partialReason: "cancelled", steps: 0, toolCalls: 0 });
    expect(mock.calls.length).toBe(0);
  });

  test("a signal that aborts during a model step ends the run without a final call", async () => {
    const mock = mockClient([{ wait: true }, { text: '{"n":1}' }]);
    const captured = capturingLogger();

    const run = await new TestHarness().run("request", {
      ...options(mock, cancelAfter(20)),
      log: captured.log,
    });

    expect(run).toMatchObject({ value: undefined, partialReason: "cancelled" });
    expect(mock.calls.length).toBe(1);
    expect(captured.lines.filter((line) => line.message === "final answer")).toEqual([]);

    expect(captured.lines.find((line) => line.message === "agent stopped early")?.fields).toMatchObject({
      reason: "cancelled",
    });
  });

  test("a tool call gets the signal, and a run cancelled while it runs stops waiting for it", async () => {
    const mock = mockClient([{ toolCalls: [{ name: "waiting", input: {} }] }, { text: '{"n":1}' }]);
    const captured = capturingLogger();

    const run = await new WaitingHarness().run("request", {
      ...options(mock, cancelAfter(20)),
      log: captured.log,
    });

    expect(run).toMatchObject({ value: undefined, partialReason: "cancelled", toolCalls: 1 });
    expect(WaitingTool.seen).toEqual(["started", "aborted"]);
    expect(mock.calls.length).toBe(1);

    expect(captured.lines.filter((line) => line.level === "warn").map((line) => line.message)).toEqual([
      "tool call cancelled",
      "agent stopped early",
    ]);
  });

  test("a cancelled run that answers with text asks for no reply", async () => {
    const mock = mockClient([{ wait: true }, { text: "never asked" }]);
    const run = await new ChatTestHarness().runText("demo", options(mock, cancelAfter(20)));

    expect(run).toMatchObject({ value: undefined, partialReason: "cancelled" });
    expect(mock.calls.length).toBe(1);
  });

  test("a cancelled run with a notebook returns the notes written before", async () => {
    const mock = mockClient([
      { toolCalls: [{ name: "write_note", input: { key: "one", value: { n: 1 } } }] },
      { wait: true },
    ]);

    const notebook = new Notebook({ entry: addInput, holds: "one number" });
    const run = await new NotesOnlyHarness().runWithNotes("request", options(mock, cancelAfter(30)), notebook);

    expect(run).toMatchObject({ value: [{ n: 1 }], partialReason: "cancelled" });
    expect(promptText(mock.calls[1])).toContain("write_note");
  });
});
