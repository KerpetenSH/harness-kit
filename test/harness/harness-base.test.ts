import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import { AiSdkAdapter } from "../../src/ai-sdk/index.ts";
import { Budget } from "../../src/budget/Budget.ts";
import {
  type CallUsage,
  type LlmAdapter,
  type LlmSession,
  Notebook,
  Run,
  type ToolPhaseHooks,
} from "../../src/index.ts";
import { SearchCapability } from "../capability/SearchCapability.ts";
import {
  bodies,
  capturingLogger,
  limits,
  log,
  mockClient,
  noRun,
  promptText,
  resetRecords,
  scriptedModel,
  spyToolbox,
  toolAnswers,
} from "../harness-kit-utils.ts";
import { addInput } from "../schemas/fake-schema.ts";
import { GrepTestHarness } from "./GrepTestHarness.ts";
import { NoteClashHarness } from "./NoteClashHarness.ts";
import { NotesOnlyHarness } from "./NotesOnlyHarness.ts";
import { RecordingSession } from "./RecordingSession.ts";
import { TestHarness } from "./TestHarness.ts";

const read = (path: string) => ({ name: "read_file", input: { path } });

const KNOWN_USAGE: CallUsage = { inputTokens: 7, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 };

function formatted(script: Parameters<typeof scriptedModel>[0], formatOnEveryCall = true) {
  const scripted = scriptedModel(script);

  const llm = new AiSdkAdapter({
    model: scripted.model,
    provider: "openai",
    modelId: "m",
    maxRetries: 0,
    formatOnEveryCall,
  });

  return { scripted, llm };
}

async function answered(llm: LlmAdapter, limitOverrides = {}) {
  const captured = capturingLogger();

  const result = await new TestHarness().run("request", {
    llm,
    run: noRun(),
    limits: limits(limitOverrides),
    now: () => 0,
    log: captured.log,
  });

  return { result, lines: captured.lines };
}

function wrapped(inner: LlmAdapter, wrap: (session: LlmSession) => LlmSession): LlmAdapter {
  return { provider: inner.provider, model: inner.model, start: (input) => wrap(inner.start(input)) };
}

function fakeSession(runTools: LlmSession["runTools"], asked: { closing: number; final: number }): LlmAdapter {
  return {
    provider: "fake",
    model: "fake-model",
    start: () => ({
      runTools,
      closingAnswer: async (output) => {
        asked.closing++;

        return { ok: true, value: output.parse({ n: 1 }), usage: KNOWN_USAGE };
      },
      finalize: async (_request, output) => {
        asked.final++;

        return { ok: true, value: output.parse({ n: 2 }), usage: [KNOWN_USAGE] };
      },
    }),
  };
}

function run(script: Parameters<typeof mockClient>[0], limitOverrides = {}, now: () => number = () => 0) {
  const mock = mockClient(script);

  const harness = new TestHarness();

  const options = {
    llm: mock.client,
    run: noRun(),
    limits: limits(limitOverrides),
    now,
    log,
  };

  const tools = { executed: spyToolbox(harness) };
  const result = harness.run("request", options);

  return { result, mock, tools };
}

describe("a harness and its run", () => {
  test("a run no workflow started is refused before the model is called; a test run is taken", async () => {
    const refused = mockClient([{ text: "done" }, { text: '{"n":1}' }]);

    const outside = new TestHarness().run("request", {
      llm: refused.client,
      run: new Run({ group: "all", every: true }),
      limits: limits(),
      now: () => 0,
      log,
    });

    await expect(outside).rejects.toThrow(
      "the harness test ran in a run no workflow started; a harness runs in a flow step of a workflow, and only a run opened with test: true runs one without",
    );

    expect(refused.calls.length).toBe(0);

    const taken = mockClient([{ text: "done" }, { text: '{"n":1}' }]);

    const inside = await new TestHarness().run("request", {
      llm: taken.client,
      run: new Run({ group: "all", every: true }, { test: true }),
      limits: limits(),
      now: () => 0,
      log,
    });

    expect(inside).toMatchObject({ value: { n: 1 }, partialReason: undefined });
  });
});

describe("agent loop", () => {
  test("runs tool calls until the model stops, then finalizes", async () => {
    const { result, mock, tools } = run([
      { toolCalls: [read("a.ts"), { name: "shell", input: { cmd: "rm -rf /" } }] },
      { toolCalls: [read("b.ts")] },
      { text: "done" },
      { text: '{"n":7}' },
    ]);

    const r = await result;

    expect(r).toMatchObject({ value: { n: 7 }, partialReason: undefined, toolCalls: 3, steps: 3 });
    expect(r.usage.length).toBe(4);
    expect(tools.executed.map((e) => e.name)).toEqual(["read_file", "read_file"]);
    expect(promptText(mock.calls[1])).toContain("unavailable tool 'shell'");

    const answers = toolAnswers(mock.calls[3]);

    expect(answers.calls.length).toBe(3);

    for (const id of answers.calls) expect(answers.results[id]).toBe(1);
    for (const call of mock.calls) expect(call.maxOutputTokens).toBe(900);

    expect(mock.calls[3]?.toolChoice).toEqual({ type: "none" });
  });

  test("a full tool call budget in the middle of a step answers the rest with an error and gives a partial result", async () => {
    const { result, mock, tools } = run([{ toolCalls: [read("a"), read("b"), read("c")] }, { text: '{"n":1}' }], {
      maxToolCalls: 2,
    });

    const r = await result;

    expect(r).toMatchObject({ value: { n: 1 }, partialReason: "tool_call_budget", toolCalls: 2, steps: 1 });
    expect(tools.executed.length).toBe(2);

    const final = promptText(mock.calls[1]);

    expect(final).toContain("not run: the tool call budget is used up");
    expect(final.match(/"type":"tool-result"/g)?.length).toBe(3);
  });

  test("a model that never stops asking for tools ends at the tool call budget", async () => {
    const script = [...Array.from({ length: 6 }, () => ({ toolCalls: [read("a")] })), { text: '{"n":2}' }];
    const { result, mock } = run(script, { maxToolCalls: 5 });
    const r = await result;

    expect(r).toMatchObject({ value: { n: 2 }, partialReason: "tool_call_budget", toolCalls: 5, steps: 6 });
    expect(mock.calls.length).toBe(7);
  });

  test("without a tool call limit every tool call runs and the result is complete", async () => {
    const script = [
      ...Array.from({ length: 25 }, () => ({ toolCalls: [read("a")] })),
      { text: "done" },
      { text: '{"n":3}' },
    ];

    const { maxToolCalls: _limit, ...unlimited } = limits();
    const mock = mockClient(script);

    const harness = new TestHarness();

    const options = {
      llm: mock.client,
      run: noRun(),
      limits: unlimited,
      now: () => 0,
      log,
    };

    const executed = spyToolbox(harness);
    const r = await harness.run("request", options);

    expect(r).toMatchObject({ value: { n: 3 }, partialReason: undefined, toolCalls: 25, steps: 26 });
    expect(executed.length).toBe(25);
  });

  test("a model that uses exactly the tool call budget and then stops gives a complete result", async () => {
    const script = [
      ...Array.from({ length: 3 }, () => ({ toolCalls: [read("a")] })),
      { text: "done" },
      { text: '{"n":11}' },
    ];

    const { result, mock, tools } = run(script, { maxToolCalls: 3 });
    const r = await result;

    expect(r).toMatchObject({ value: { n: 11 }, partialReason: undefined, toolCalls: 3, steps: 4 });
    expect(tools.executed.length).toBe(3);
    expect(mock.calls.length).toBe(5);
  });

  test("a time budget that is already over skips the steps and still finalizes", async () => {
    const { result, mock } = run(
      [{ text: '{"n":4}' }],
      { stepDeadline: 100, finalizeDeadline: Date.now() + 60_000 },
      () => 100,
    );

    const r = await result;

    expect(r).toMatchObject({ value: { n: 4 }, partialReason: "time_budget", steps: 0 });
    expect(mock.calls.length).toBe(1);
  });

  test("a step that runs past the deadline is aborted and the review finalizes as partial", async () => {
    const { result } = run(
      [{ wait: true }, { text: '{"n":5}' }],
      { stepDeadline: Date.now() + 50, finalizeDeadline: Date.now() + 60_000 },
      Date.now,
    );

    expect(await result).toMatchObject({ value: { n: 5 }, partialReason: "time_budget", steps: 1 });
  });

  test("a model error in a step still tries to finalize", async () => {
    const { result } = run([{ error: new Error("overloaded") }, { text: '{"n":6}' }]);

    expect(await result).toMatchObject({ value: { n: 6 }, partialReason: "model_error", error: "overloaded" });
  });

  test("when the final answer also fails there is no value and the reason is model_error", async () => {
    const { result } = run([{ error: new Error("down") }, { error: new Error("still down") }]);
    const r = await result;

    expect(r).toMatchObject({ value: undefined, partialReason: "model_error" });
    expect(r.usage.length).toBe(2);
  });

  test("a call whose capability the group does not give fails at the call, is counted and the run goes on", async () => {
    const mock = mockClient([
      { toolCalls: [{ name: "grep", input: { pattern: "x" } }, read("a")] },
      { text: "done" },
      { text: '{"n":2}' },
    ]);

    resetRecords();

    const captured = capturingLogger();

    const result = await new GrepTestHarness().run("request", {
      llm: mock.client,
      run: noRun(),
      limits: limits({ maxToolCalls: 2 }),
      now: () => 0,
      log: captured.log,
    });

    expect(result).toMatchObject({ value: { n: 2 }, partialReason: undefined, toolCalls: 2 });
    expect(bodies.map((body) => body.name)).toEqual(["grep", "read_file"]);

    expect(promptText(mock.calls[1])).toContain(
      'grep failed: FakeGrepTool.searcher needs the capability search, which the permission group \\"none\\" does not give',
    );

    expect(captured.lines.filter((line) => line.level === "warn")).toEqual([]);
  });

  test("a step with only invalid tool calls answers each once and keeps going", async () => {
    const { result, mock, tools } = run([
      {
        toolCalls: [
          { name: "shell", input: {} },
          { name: "read_file", raw: "{oops" },
        ],
      },
      { text: "done" },
      { text: '{"n":8}' },
    ]);

    expect(await result).toMatchObject({ value: { n: 8 }, partialReason: undefined, toolCalls: 2, steps: 2 });
    expect(tools.executed).toEqual([]);

    const answers = toolAnswers(mock.calls[1]);

    expect(answers.calls.length).toBe(2);

    for (const id of answers.calls) expect(answers.results[id]).toBe(1);
  });

  test("a tool call cut off by the output limit is not run, gets one error result and the review finalizes complete", async () => {
    const mock = mockClient([
      { toolCalls: [read("a"), { name: "shell", input: {} }], finish: "length" },
      { text: '{"n":12}' },
    ]);

    const captured = capturingLogger();

    const harness = new TestHarness();

    const options = {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log: captured.log,
    };

    const executed = spyToolbox(harness);
    const r = await harness.run("request", options);

    expect(r).toMatchObject({ value: { n: 12 }, partialReason: undefined, toolCalls: 1, steps: 1 });
    expect(executed).toEqual([]);
    expect(mock.calls.length).toBe(2);

    const answers = toolAnswers(mock.calls[1]);

    expect(answers.calls.length).toBe(2);

    for (const id of answers.calls) expect(answers.results[id]).toBe(1);

    expect(promptText(mock.calls[1])).toContain("not run: the answer was cut off");

    expect(captured.lines.filter((line) => line.level === "warn").map((line) => line.message)).toEqual([
      "tool call cut off",
      "tool call refused",
    ]);

    expect(JSON.stringify(mock.calls[1]?.prompt[3])).toMatch(/"toolName":"read_file".*"toolName":"shell"/);
  });

  test("a tool call during the final answer after a budget stop is retried", async () => {
    const { result, mock } = run(
      [{ toolCalls: [read("a"), read("b")] }, { toolCalls: [read("c")] }, { text: '{"n":10}' }],
      { maxToolCalls: 1 },
    );

    const r = await result;

    expect(r).toMatchObject({ value: { n: 10 }, partialReason: "tool_call_budget", steps: 1 });
    expect(r.usage.map((u) => u.inputTokens)).toEqual([100, 100, 100]);
    expect(mock.calls.length).toBe(3);
  });

  test("output that never validates gives no value and model_error", async () => {
    const { result } = run([{ text: "done" }, { text: "{}" }, { text: "[]" }]);

    expect(await result).toMatchObject({ value: undefined, partialReason: "model_error" });
  });
});

describe("output format on every call", () => {
  test("the harness gives the session its output: every call sends the final answer's format and the answer is still checked three times", async () => {
    const scripted = scriptedModel([
      { toolCalls: [read("a.ts")] },
      { text: "done" },
      { text: "{}" },
      { text: '{"n":4}' },
    ]);

    const llm = new AiSdkAdapter({
      model: scripted.model,
      provider: "openai",
      modelId: "m",
      maxRetries: 0,
      formatOnEveryCall: true,
    });

    const r = await new TestHarness().run("request", { llm, run: noRun(), limits: limits(), now: () => 0, log });

    expect(r).toMatchObject({ value: { n: 4 }, partialReason: undefined, steps: 2 });
    expect(scripted.calls).toHaveLength(4);

    const format = scripted.calls[3]?.responseFormat;

    expect(format).toMatchObject({ type: "json", schema: { type: "object" } });

    for (const call of scripted.calls) expect(call.responseFormat).toEqual(format);

    expect(scripted.calls.map((call) => call.toolChoice)).toEqual([
      { type: "auto" },
      { type: "auto" },
      { type: "none" },
      { type: "none" },
    ]);
  });

  test("without formatOnEveryCall the tool steps send no format and only the final answer does", async () => {
    const { result, mock } = run([{ toolCalls: [read("a.ts")] }, { text: "done" }, { text: '{"n":1}' }]);

    expect(await result).toMatchObject({ value: { n: 1 } });
    expect(mock.calls.map((call) => call.responseFormat?.type)).toEqual([undefined, undefined, "json"]);
  });
});

describe("answer from the closing step", () => {
  test("a closing text that fits the output is the answer: no final call, and the final answer line says closing_step with the closing step's usage", async () => {
    const { scripted, llm } = formatted([
      [{ toolCalls: [read("a.ts")] }, { input: 900, output: 20, cacheRead: 0, cacheWrite: 800 }],
      [{ text: '{"n":5}' }, { input: 950, output: 7, cacheRead: 896, cacheWrite: 0 }],
    ]);

    const { result, lines } = await answered(llm);

    expect(result).toMatchObject({ value: { n: 5 }, partialReason: undefined, error: undefined, steps: 2 });
    expect(scripted.calls).toHaveLength(2);
    expect(scripted.calls.map((call) => call.toolChoice)).toEqual([{ type: "auto" }, { type: "auto" }]);
    expect(lines.filter((line) => line.message === "closing step is no answer")).toEqual([]);

    expect(lines.find((line) => line.message === "final answer")?.fields).toEqual({
      harness: "test",
      source: "closing_step",
      ok: true,
      ms: 0,
      attempts: 1,
      input_tokens: 950,
      output_tokens: 7,
      cache_read_tokens: 896,
      cache_write_tokens: 0,
    });
  });

  test("the run's usage counts the closing step once", async () => {
    const { llm } = formatted([
      [{ toolCalls: [read("a.ts")] }, { input: 900, output: 20 }],
      [{ text: '{"n":5}' }, { input: 950, output: 7 }],
    ]);

    const { result } = await answered(llm);

    expect(result.usage.map((call) => call.inputTokens)).toEqual([900, 950]);
    expect(result.totals).toMatchObject({ calls: 2, inputTokens: 1850, outputTokens: 27 });
  });

  test("a closing text that is no JSON or does not fit the schema is logged, and the final call is made with the same request and tries as without the closing step", async () => {
    for (const closing of ["looked around", '{"n":"x"}']) {
      const script = [{ text: closing }, { text: "{}" }, { text: "[]" }, { text: '{"n":4}' }];
      const on = formatted(script);
      const off = formatted(script, false);
      const { result, lines } = await answered(on.llm);

      await answered(off.llm);

      expect(result).toMatchObject({ value: { n: 4 }, partialReason: undefined, steps: 1 });
      expect(on.scripted.calls).toHaveLength(4);

      const request = (call: (typeof on.scripted.calls)[number] | undefined) => ({
        prompt: call?.prompt,
        tools: call?.tools,
        toolChoice: call?.toolChoice,
        responseFormat: call?.responseFormat,
      });

      expect(on.scripted.calls.slice(1).map(request)).toEqual(off.scripted.calls.slice(1).map(request));
      expect(promptText(on.scripted.calls[1])).toContain("report now");

      const refused = lines.filter((line) => line.message === "closing step is no answer");

      expect(refused).toHaveLength(1);
      expect(refused[0]?.level).toBe("info");
      expect(refused[0]?.fields.error).toContain(closing === "looked around" ? "could not parse" : "did not match");

      expect(lines.find((line) => line.message === "final answer")?.fields).toMatchObject({
        source: "final_call",
        ok: true,
        attempts: 3,
        input_tokens: 300,
      });

      expect(result.usage).toHaveLength(4);
    }
  });

  test("three failed final calls after a closing text that is no answer still end as no value and model_error", async () => {
    const { scripted, llm } = formatted([{ text: "done" }, { text: "{}" }, { text: "[]" }, { text: '{"n":"x"}' }]);

    const { result } = await answered(llm);

    expect(result).toMatchObject({ value: undefined, partialReason: "model_error" });
    expect(scripted.calls).toHaveLength(4);
  });

  test("a tool call budget hit keeps the final call", async () => {
    const { scripted, llm } = formatted([{ toolCalls: [read("a"), read("b")] }, { text: '{"n":10}' }]);

    const { result, lines } = await answered(llm, { maxToolCalls: 1 });

    expect(result).toMatchObject({ value: { n: 10 }, partialReason: "tool_call_budget" });
    expect(scripted.calls[1]?.toolChoice).toEqual({ type: "none" });
    expect(lines.find((line) => line.message === "final answer")?.fields.source).toBe("final_call");
  });

  test("a model error in the tool phase keeps the final call", async () => {
    const { scripted, llm } = formatted([
      { toolCalls: [read("a")] },
      { error: new Error("overloaded") },
      { text: '{"n":6}' },
    ]);

    const { result, lines } = await answered(llm);

    expect(result).toMatchObject({ value: { n: 6 }, partialReason: "model_error", error: "overloaded" });
    expect(scripted.calls[2]?.toolChoice).toEqual({ type: "none" });
    expect(lines.find((line) => line.message === "final answer")?.fields.source).toBe("final_call");
  });

  test("a session that offers a closing answer is not asked for it when the tool phase ended at the tool call budget, the time budget or a model error", async () => {
    const phases: LlmSession["runTools"][] = [
      async (hooks) => {
        await hooks.runTool({ id: "1", name: "read_file", input: { path: "a" } });
        await hooks.runTool({ id: "2", name: "read_file", input: { path: "b" } });

        return { ok: true, steps: 1 };
      },
      async () => ({ ok: false, kind: "aborted", error: "late", steps: 1 }),
      async () => ({ ok: false, kind: "model_error", error: "down", steps: 1 }),
    ];

    const reasons: (string | undefined)[] = [];

    for (const phase of phases) {
      const asked = { closing: 0, final: 0 };
      const { result } = await answered(fakeSession(phase, asked), { maxToolCalls: 1 });

      reasons.push(result.partialReason);

      expect(asked).toEqual({ closing: 0, final: 1 });
      expect(result.value).toEqual({ n: 2 });
    }

    expect(reasons).toEqual(["tool_call_budget", "time_budget", "model_error"]);
  });

  test("a session that offers a closing answer gives it after a tool phase the model ended", async () => {
    const asked = { closing: 0, final: 0 };
    const { result } = await answered(fakeSession(async () => ({ ok: true, steps: 1 }), asked));

    expect(asked).toEqual({ closing: 1, final: 0 });
    expect(result.value).toEqual({ n: 1 });
    expect(result.usage).toEqual([]);
  });

  test("a wrapping session that does not forward closingAnswer is refused before the first model call", async () => {
    const { scripted, llm } = formatted([{ toolCalls: [read("a.ts")] }, { text: '{"n":5}' }, { text: '{"n":6}' }]);

    const forgetful = wrapped(
      llm,
      (inner) =>
        ({
          runTools: (hooks: ToolPhaseHooks, signal: AbortSignal) => inner.runTools(hooks, signal),
          finalize: <T>(request: string, output: z.ZodType<T>, signal: AbortSignal) =>
            inner.finalize(request, output, signal),
        }) as unknown as LlmSession,
    );

    await expect(answered(forgetful)).rejects.toThrow(
      "the session of the model client openai/m has no closingAnswer; a session that wraps another must forward it",
    );

    expect(scripted.calls).toHaveLength(0);
  });

  test("a recording wrapper that forwards closingAnswer gets the closing step answer and records every call once", async () => {
    const { scripted, llm } = formatted([
      [{ toolCalls: [read("a.ts")] }, { input: 900, output: 20 }],
      [{ text: '{"n":5}' }, { input: 950, output: 7 }],
    ]);

    const sessions: RecordingSession[] = [];

    const recording = wrapped(llm, (inner) => {
      const session = new RecordingSession(inner);

      sessions.push(session);

      return session;
    });

    const { result, lines } = await answered(recording);

    expect(result.value).toEqual({ n: 5 });
    expect(scripted.calls).toHaveLength(2);
    expect(lines.find((line) => line.message === "final answer")?.fields.source).toBe("closing_step");
    expect(sessions[0]?.usage).toEqual([...result.usage]);
  });

  test("without formatOnEveryCall a closing text that fits is not taken: the final call is made as before", async () => {
    const { scripted, llm } = formatted([{ toolCalls: [read("a")] }, { text: '{"n":5}' }, { text: '{"n":6}' }], false);

    const { result, lines } = await answered(llm);

    expect(result).toMatchObject({ value: { n: 6 }, partialReason: undefined });
    expect(scripted.calls).toHaveLength(3);
    expect(scripted.calls.map((call) => call.responseFormat?.type)).toEqual([undefined, undefined, "json"]);
    expect(lines.filter((line) => line.message === "closing step is no answer")).toEqual([]);

    expect(lines.find((line) => line.message === "final answer")?.fields).toMatchObject({
      source: "final_call",
      attempts: 1,
    });
  });
});

describe("notebook", () => {
  const note = (key: string, n: unknown) => ({ name: "write_note", input: { key, value: { n } } });

  async function noted(script: Parameters<typeof mockClient>[0], limitOverrides = {}, capacity?: number) {
    const mock = mockClient(script);
    const captured = capturingLogger();

    const notebook = new Notebook({
      entry: addInput,
      holds: "one number",
      ...(capacity === undefined ? {} : { capacity }),
    });

    const result = await new TestHarness().runWithNotes(
      "request",
      { llm: mock.client, run: noRun(), limits: limits(limitOverrides), now: () => 0, log: captured.log },
      notebook,
    );

    return { result, notebook, mock, lines: captured.lines };
  }

  test("a harness without an output and a finalize request runs with a notebook, and a plain run of it is refused before any model call", async () => {
    const mock = mockClient([{ toolCalls: [note("only", 1)] }, { text: "done" }]);
    const options = { llm: mock.client, run: noRun(), limits: limits(), now: () => 0, log: capturingLogger().log };
    const harness = new NotesOnlyHarness();

    await expect(harness.run("request", options)).rejects.toThrow(
      "the harness notes-only has no output and finalizeRequest, so it has no final answer; give it both, or run it with a notebook",
    );

    expect(mock.calls.length).toBe(0);

    const result = await harness.runWithNotes(
      "request",
      options,
      new Notebook({ entry: addInput, holds: "one number" }),
    );

    expect(result).toMatchObject({ value: [{ n: 1 }], partialReason: undefined, steps: 2 });
  });

  test("the model writes its answer into the notebook: no call sends a format, no final call is made, and the caller reads the notes", async () => {
    const { result, notebook, mock, lines } = await noted([
      { toolCalls: [read("a.ts"), note("first", 2)] },
      { toolCalls: [note("second", 3), { name: "list_notes", input: {} }] },
      { toolCalls: [note("first", 4), { name: "remove_note", input: { key: "second" } }] },
      { text: "done" },
    ]);

    expect(result).toEqual({
      value: [{ n: 4 }],
      partialReason: undefined,
      error: undefined,
      toolCalls: 1,
      steps: 4,
      usage: expect.any(Array),
      totals: expect.objectContaining({ calls: 4 }),
      assignments: [],
      compactions: 0,
    });

    expect(notebook.keys()).toEqual(["first"]);
    expect(notebook.values()).toEqual([{ n: 4 }]);

    expect(mock.calls.length).toBe(4);
    expect(mock.calls.map((call) => call.responseFormat?.type)).toEqual([undefined, undefined, undefined, undefined]);

    expect(mock.calls[0]?.tools?.map((tool) => tool.name)).toEqual([
      "read_file",
      "write_note",
      "list_notes",
      "remove_note",
    ]);

    expect(JSON.stringify(mock.calls[0]?.tools)).toContain("A note is one number.");
    expect(promptText(mock.calls[1])).toContain('note \\"first\\" written; the notebook holds 1');
    expect(promptText(mock.calls[2])).toContain("first\\nsecond");

    expect(lines.filter((line) => line.message === "notebook call").map((line) => line.fields)).toEqual([
      { harness: "test", tool: "write_note", ok: true },
      { harness: "test", tool: "write_note", ok: true },
      { harness: "test", tool: "list_notes", ok: true },
      { harness: "test", tool: "write_note", ok: true },
      { harness: "test", tool: "remove_note", ok: true },
    ]);

    expect(lines.find((line) => line.message === "notebook read")?.fields).toEqual({
      harness: "test",
      notes: 1,
      partial: undefined,
    });

    expect(lines.some((line) => line.message === "final answer")).toBe(false);
  });

  test("a notebook that is full ends the run after that step: no further model call and no partial reason", async () => {
    const { result, notebook, mock } = await noted(
      [{ toolCalls: [read("a.ts")] }, { toolCalls: [note("verdict", 5)] }, { text: "never asked for" }],
      { maxToolCalls: 1 },
      1,
    );

    expect(result).toMatchObject({ partialReason: undefined, error: undefined, toolCalls: 1, steps: 2 });
    expect(notebook.values()).toEqual([{ n: 5 }]);
    expect(mock.calls.length).toBe(2);

    expect(JSON.stringify(mock.calls[0]?.tools)).toContain(
      "The notebook takes one note, and your work ends when it is full.",
    );
  });

  test("a note outside the notebook's entry is refused to the model, fills nothing, and the run goes on", async () => {
    const { result, notebook, mock } = await noted(
      [{ toolCalls: [note("verdict", "five")] }, { toolCalls: [note("verdict", 5)] }],
      {},
      1,
    );

    expect(result).toMatchObject({ partialReason: undefined, steps: 2 });
    expect(notebook.values()).toEqual([{ n: 5 }]);
    expect(mock.calls.length).toBe(2);
    expect(promptText(mock.calls[1])).toContain("Invalid input for tool write_note");
  });

  test("an error of the notebook goes back to the model as the call's error", async () => {
    const { notebook, mock } = await noted([
      { toolCalls: [{ name: "remove_note", input: { key: "none" } }] },
      { text: "done" },
    ]);

    expect(notebook.size).toBe(0);
    expect(promptText(mock.calls[1])).toContain('no note has the key \\"none\\"');
  });

  test("a reply cut off by the output limit does not end the run as if the model had ended it: the notes are kept, with the error", async () => {
    const { result, notebook, mock, lines } = await noted([
      { toolCalls: [note("first", 2)] },
      { text: "the next one is", finish: "length" },
    ]);

    expect(result).toMatchObject({
      partialReason: "model_error",
      error: "the model's reply was cut off at its output limit before it ended the run",
      steps: 2,
    });

    expect(notebook.values()).toEqual([{ n: 2 }]);
    expect(mock.calls.length).toBe(2);

    expect(lines.filter((line) => line.message === "model step cut off")).toEqual([
      { level: "warn", message: "model step cut off", fields: { steps: 2 } },
    ]);
  });

  test("the notebook tools take nothing from the tool call budget, and calling a refused tool during drain stops the run while keeping notes written in that step", async () => {
    const { result, notebook, mock, lines } = await noted(
      [
        { toolCalls: [read("a"), read("b"), note("first", 1)] },
        { toolCalls: [read("c"), note("second", 2)] },
        { toolCalls: [note("third", 50)] },
      ],
      { maxToolCalls: 1 },
    );

    expect(result).toMatchObject({ partialReason: "tool_call_budget", toolCalls: 1, steps: 2 });
    expect(notebook.values()).toEqual([{ n: 1 }, { n: 2 }]);
    expect(mock.calls.length).toBe(2);
    expect(promptText(mock.calls[1])).toContain("not run: the tool call budget is used up");

    expect(lines.filter((line) => line.message === "tool call skipped")).toEqual([
      {
        level: "info",
        message: "tool call skipped",
        fields: { harness: "test", tool: "read_file", reason: "tool_call_budget", calls: 1 },
      },
      {
        level: "info",
        message: "tool call skipped",
        fields: { harness: "test", tool: "read_file", reason: "tool_call_budget", calls: 1 },
      },
    ]);
  });

  test("when the tool call budget runs out, sequential write_note steps drain until the model ends with a reply", async () => {
    const { result, notebook, mock } = await noted(
      [
        { toolCalls: [read("a"), read("b")] },
        { toolCalls: [note("first", 1)] },
        { toolCalls: [note("second", 2)] },
        { toolCalls: [note("third", 3)] },
        { text: "Done" },
      ],
      { maxToolCalls: 1 },
    );

    expect(result).toMatchObject({ partialReason: "tool_call_budget", toolCalls: 1, steps: 5 });
    expect(notebook.values()).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
    expect(mock.calls.length).toBe(5);
  });

  test("during notebook drain, a failed write_note gets a retry while repeated idle notebook calls stop cleanly", async () => {
    const recovered = await noted(
      [
        { toolCalls: [read("a"), read("b")] },
        { toolCalls: [{ name: Notebook.WRITE, input: { key: "bad", value: { n: "nope" } } }] },
        { toolCalls: [note("fixed", 7)] },
        { text: "Done" },
      ],
      { maxToolCalls: 1 },
    );

    expect(recovered.result).toMatchObject({ partialReason: "tool_call_budget", toolCalls: 1, steps: 4 });
    expect(recovered.notebook.values()).toEqual([{ n: 7 }]);

    const idle = await noted(
      [
        { toolCalls: [read("a"), read("b")] },
        { toolCalls: [{ name: Notebook.LIST, input: {} }] },
        { toolCalls: [{ name: Notebook.LIST, input: {} }] },
        { toolCalls: [note("never", 9)] },
      ],
      { maxToolCalls: 1 },
    );

    expect(idle.result).toMatchObject({ partialReason: "tool_call_budget", toolCalls: 1, steps: 3 });
    expect(idle.notebook.values()).toEqual([]);
    expect(idle.mock.calls.length).toBe(3);
  });

  test("a time budget that runs out ends the run at once, and the notes written so far are kept", async () => {
    let clock = 0;
    const mock = mockClient([{ toolCalls: [note("first", 6)] }, { text: "done" }]);
    const notebook = new Notebook({ entry: addInput, holds: "one number" });

    const result = await new TestHarness().runWithNotes(
      "request",
      {
        llm: mock.client,
        run: noRun(),
        limits: limits({ stepDeadline: 10, finalizeDeadline: 20 }),
        now: () => {
          clock += 6;

          return clock;
        },
        log,
      },
      notebook,
    );

    expect(result).toMatchObject({ partialReason: "time_budget" });
    expect(notebook.values()).toEqual([{ n: 6 }]);
    expect(mock.calls.length).toBe(1);
  });

  test("a model that ends without a note leaves the notebook empty, and the run says nothing against it", async () => {
    const { result, notebook } = await noted([{ toolCalls: [read("a")] }, { text: "nothing to report" }]);

    expect(result).toMatchObject({ value: [], partialReason: undefined, error: undefined });
    expect(notebook.size).toBe(0);
  });

  test("a model step that fails ends the run with the step's error, and the notes written before it are kept", async () => {
    const kept = await noted([{ toolCalls: [note("first", 4)] }, { error: new Error("overloaded") }]);

    expect(kept.result).toMatchObject({ partialReason: "model_error", error: "overloaded" });
    expect(kept.notebook.values()).toEqual([{ n: 4 }]);
    expect(kept.mock.calls.length).toBe(2);

    const empty = await noted([{ error: new Error("overloaded") }]);

    expect(empty.result).toMatchObject({ partialReason: "model_error", error: "overloaded" });
    expect(empty.notebook.size).toBe(0);
  });

  test("a harness with a tool named like a notebook tool is refused before the first model call", async () => {
    const mock = mockClient([{ text: "done" }]);

    const run = new NoteClashHarness().runWithNotes(
      "request",
      { llm: mock.client, run: noRun(), limits: limits(), now: () => 0, log },
      new Notebook({ entry: addInput, holds: "one number" }),
    );

    await expect(run).rejects.toThrow("the harness note-clash has a tool named write_note, which is a notebook tool");
    expect(mock.calls.length).toBe(0);
  });

  test("without a notebook the harness runs as before: the answer format is sent and the final call is made", async () => {
    const mock = mockClient([{ text: "done" }, { text: JSON.stringify({ n: 1 }) }]);

    const result = await new TestHarness().run("request", {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log,
    });

    expect(result).toMatchObject({ value: { n: 1 }, partialReason: undefined });
    expect(mock.calls[0]?.tools?.map((tool) => tool.name)).toEqual(["read_file"]);
    expect(mock.calls[1]?.responseFormat?.type).toBe("json");
  });
});

describe("progress lines", () => {
  test("every listed tool is offered to the model, and each tool call, model step and the final answer is logged", async () => {
    resetRecords();

    const mock = mockClient([
      { toolCalls: [{ name: "grep", input: { pattern: "secret" } }, read("a.ts")] },
      { text: "done" },
      { text: '{"n":3}' },
    ]);

    const captured = capturingLogger();

    const run = new Run({ group: "all", every: true }, { test: true }).give(SearchCapability, new SearchCapability());

    const harness = new GrepTestHarness();

    const options = {
      llm: mock.client,
      run,
      limits: limits(),
      now: () => 0,
      log: captured.log,
    };

    const result = await harness.run("request", options);

    expect(result).toMatchObject({ value: { n: 3 }, partialReason: undefined, toolCalls: 2, steps: 2 });
    expect(mock.calls[0]?.tools?.map((tool) => tool.name)).toEqual(["read_file", "grep"]);

    expect(bodies).toEqual([
      { name: "grep", input: { pattern: "secret" } },
      { name: "read_file", input: { path: "a.ts" } },
    ]);

    expect(captured.lines.filter((line) => line.level === "warn")).toEqual([]);

    expect(captured.lines.filter((line) => line.level === "info")).toEqual([
      {
        level: "info",
        message: "tool call",
        fields: { harness: "test-with-grep", tool: "grep", input: "pattern=secret", ok: true, calls: 1 },
      },
      {
        level: "info",
        message: "tool call",
        fields: { harness: "test-with-grep", tool: "read_file", input: "path=a.ts", ok: true, calls: 2 },
      },
      {
        level: "info",
        message: "model step",
        fields: { harness: "test-with-grep", step: 1, ms: 0, input_tokens: 100, output_tokens: 10 },
      },
      {
        level: "info",
        message: "model step",
        fields: { harness: "test-with-grep", step: 2, ms: 0, input_tokens: 100, output_tokens: 10 },
      },
      {
        level: "info",
        message: "final answer",
        fields: {
          harness: "test-with-grep",
          source: "final_call",
          ok: true,
          ms: 0,
          attempts: 1,
          input_tokens: 100,
          output_tokens: 10,
        },
      },
    ]);
  });

  test("the model step and final answer lines hold the cache read and cache write tokens", async () => {
    const mock = mockClient([
      [{ toolCalls: [read("a.ts")] }, { input: 900, output: 20, cacheRead: 0, cacheWrite: 800 }],
      [{ text: "done" }, { input: 950, output: 5, cacheRead: 896, cacheWrite: 0 }],
      [{ text: '{"n":1}' }, { input: 1000, output: 8, cacheRead: 768, cacheWrite: 128 }],
    ]);

    const captured = capturingLogger();

    await new TestHarness().run("request", {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log: captured.log,
    });

    const timed = captured.lines.filter((line) => line.message === "model step" || line.message === "final answer");

    expect(timed.map((line) => [line.message, line.fields.cache_read_tokens, line.fields.cache_write_tokens])).toEqual([
      ["model step", 0, 800],
      ["model step", 896, 0],
      ["final answer", 768, 128],
    ]);
  });

  test("the final answer line leaves the cache tokens out when the usage of an attempt is not known", async () => {
    const mock = mockClient([
      { text: "done" },
      [{ text: "not json" }, { cacheRead: 100, cacheWrite: 5 }],
      [{ text: '{"n":1}' }, { input: 1000, output: 8, cacheRead: 768, cacheWrite: 128 }],
    ]);

    const captured = capturingLogger();

    await new TestHarness().run("request", {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log: captured.log,
    });

    const final = captured.lines.find((line) => line.message === "final answer");

    expect(final?.fields).toMatchObject({ attempts: 2, input_tokens: undefined });
    expect(final?.fields.cache_read_tokens).toBeUndefined();
    expect(final?.fields.cache_write_tokens).toBeUndefined();
  });

  test("a model step line holds the time since the step before it, and the final answer line its own time", async () => {
    let clock = 0;

    const mock = mockClient([{ toolCalls: [read("a.ts")] }, { text: "done" }, { text: '{"n":1}' }]);
    const captured = capturingLogger();

    const harness = new TestHarness();

    const options = {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => {
        clock += 5;

        return clock;
      },
      log: captured.log,
    };

    await harness.run("request", options);

    const timed = captured.lines.filter((line) => line.message === "model step" || line.message === "final answer");

    expect(timed.map((line) => line.message)).toEqual(["model step", "model step", "final answer"]);

    for (const line of timed) expect(line.fields?.ms).toBeGreaterThan(0);
  });

  test("a long tool input is cut in the log and a tool output is never logged", async () => {
    resetRecords();

    const long = "x".repeat(500);
    const mock = mockClient([{ toolCalls: [read(long)] }, { text: "done" }, { text: '{"n":1}' }]);
    const captured = capturingLogger();

    await new TestHarness().run("request", {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log: captured.log,
    });

    const line = captured.lines.find((entry) => entry.message === "tool call");

    expect(line?.fields?.input).toBe(`path=${"x".repeat(195)}...`);
    expect(Object.keys(line?.fields ?? {}).sort()).toEqual(["calls", "harness", "input", "ok", "tool"]);
  });
});

describe("budget", () => {
  test("refuses limits that are negative, not finite or out of order", () => {
    for (const bad of [
      limits({ maxToolCalls: -1 }),
      limits({ maxToolCalls: Number.NaN }),
      limits({ stepDeadline: 10, finalizeDeadline: 5 }),
    ]) {
      expect(() => new Budget(bad, () => 0)).toThrow();
    }
  });
});

describe("finalize compaction", () => {
  test("compacts proactively before finalize when the last tool step filled the context window", async () => {
    const mock = mockClient([
      [{ toolCalls: [read("a.ts")] }, { input: 500, output: 10 }],
      [{ text: "done" }, { input: 860, output: 10 }],
      [{ text: "## Done\nRead a.ts." }, { input: 700, output: 20 }],
      [{ text: '{"n":7}' }, { input: 200, output: 5 }],
    ]);

    const r = await new TestHarness().run("request", {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log,
      contextWindow: 1000,
    });

    expect(r).toMatchObject({ value: { n: 7 }, partialReason: undefined, compactions: 1 });
    expect(mock.calls).toHaveLength(4);
  });

  test("recovers once when finalize returns context_overflow without polluting unknownCounts", async () => {
    const overflow = Object.assign(new Error("prompt is too long"), { statusCode: 400 });

    const mock = mockClient([
      [{ toolCalls: [read("a.ts")] }, { input: 500, output: 10 }],
      [{ text: "done" }, { input: 520, output: 10 }],
      { error: overflow },
      [{ text: "## Done\nRead a.ts." }, { input: 400, output: 20 }],
      [{ text: '{"n":9}' }, { input: 200, output: 5 }],
    ]);

    const r = await new TestHarness().run("request", {
      llm: mock.client,
      run: noRun(),
      limits: limits(),
      now: () => 0,
      log,
      contextWindow: 1000,
    });

    expect(r).toMatchObject({ value: { n: 9 }, partialReason: undefined, compactions: 1 });
    expect(r.totals.unknownCounts).toBe(0);
    expect(mock.calls).toHaveLength(5);
  });
});
