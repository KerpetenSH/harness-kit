import type { z } from "zod";
import { Budget } from "../budget/Budget.ts";
import type { PartialReason } from "../budget/types/budget.ts";
import { UsageTally } from "../budget/UsageTally.ts";
import { briefInput } from "../harness-kit-utils.ts";
import type { LlmSession, ToolPhaseOutcome } from "../llm/types/llm.ts";
import type { Run } from "../run/Run.ts";
import { RunScope } from "../run/RunScope.ts";
import type { RunFailure } from "../run/types/run.ts";
import { toolSpec } from "../tool/Tool.decorator.ts";
import { Toolbox } from "../tool/Toolbox.ts";
import type { BoundTool, ToolOutcome, ToolSpec } from "../tool/types/tool.ts";
import type { AnswerBook } from "./AnswerBook.ts";
import { harnessSpec } from "./Harness.decorator.ts";
import type { FinalAnswer, HarnessLogger, HarnessOptions, HarnessRun, HarnessSpec } from "./types/harness.ts";

/**
 * Runs a model with the harness's tools on one request. A harness keeps no state of a run: everything a run needs comes
 * in its options or from the open run, so one harness object serves runs at the same time. Its tools run in the run
 * the options name, or else in the run that is open. Its tools are given once with `bind`; a harness that is never
 * bound builds its own the first time it runs.
 *
 * A harness runs in a flow step of a workflow: the workflow checked the run's grant against the harness when it started. In
 * a run no workflow started, `run` throws before the model is called, unless the run was opened with `test: true`.
 *
 * A run that cannot make ready what a tool takes ends the harness run: `run` throws the build's error as it is, the
 * model is not called again and gives no final answer. Harness runs that share that run end the same way, at their next
 * tool call or step, and one that starts in a failed run throws at once.
 *
 * The step deadline of the limits holds for a tool call too: one timer aborts the model call and ends the wait for a
 * tool. A tool call that has not ended by then is answered with an error that names the tool and says it did not
 * finish, a warning is logged, the call stays counted, and the run ends as after any step that ran past the deadline:
 * its reason is `time_budget` and the final answer is asked for. The harness only stops waiting; it does not cancel the
 * tool's work. The tool goes on in the scope of its run, where its `@Use` fields still read the run's instances, and a
 * process it started keeps running until it ends or the program exits, so a capability that starts programs still
 * bounds them itself. What the tool returns or throws later is dropped: it reaches neither the model, the usage nor
 * the log. A run it fails later by a build that throws is still a failed run for whatever runs in it next.
 *
 * The answer comes from a separate final call that sends `finalizeRequest` and checks the reply against `output`, up to
 * three times. One case skips it: when the session sends the answer's format on every tool step (the provider
 * adapter's `formatOnEveryCall`) and the model ended the tool phase by writing text, not by hitting a limit or an
 * error, that text is checked against `output` the same way and, when it fits, is the answer. When it does not fit,
 * `closing step is no answer` is logged with the error and the final call is made as usual. The `final answer` log
 * line says which way the answer came in `source` (`closing_step` or `final_call`); for `closing_step` its `attempts`
 * is 1 and its token fields are those of the closing step, which the run's usage counts once, as a model step. A
 * session without `closingAnswer`, such as a wrapper that does not forward it, is refused before the first model call.
 *
 * A harness whose `answerBook` gives a book takes its answer from that book instead (`source` `answer_tools`): the
 * session gets the book's tools beside the harness's own and no answer format, and no closing answer or final call is
 * asked for. A call of a book's tool takes nothing from the tool call budget and runs even after the budget is used up.
 * When the tool call budget runs out, the model gets one more step, in which only the book's tools run, so that it can
 * write what it has; a time budget that runs out or a model step that fails ends the tool phase at once. A book that
 * says its answer is `complete()` ends the tool phase after the step that completed it, as a run the model ended: no
 * further model call is made and no partial reason is set for a budget that ran out with that step. The answer is
 * what the book holds then, checked against `output`: the run's `partialReason` says when it was cut short, and a book
 * that holds no answer ends the run without a value. The run's `error` is then the failed model step's error, when a
 * step failed, and otherwise says that the book holds no answer. A reply that ran into the output limit before the
 * model called a tool or finished it counts as a failed step: with no final call to follow, taking it as the model's
 * own ending would end the run as complete with whatever the book happened to hold.
 */
export abstract class HarnessBase<
  Request = unknown,
  Output = unknown,
  Options extends HarnessOptions = HarnessOptions,
> {
  private static readonly LOGGED_INPUT_CHARS = 200;

  private static readonly CUT_OFF_REPLY = "the model's reply was cut off at its output limit before it ended the run";

  private static readonly SKIPPED_TOOL_CALL: Readonly<Record<PartialReason, string>> = {
    tool_call_budget: "not run: the tool call budget is used up; give your final answer now",
    time_budget: "not run: the time budget is used up; give your final answer now",
    model_error: "not run: the run is ending; give your final answer now",
  };

  public readonly spec: HarnessSpec;
  protected readonly skippedToolCall: Readonly<Record<PartialReason, string>> = HarnessBase.SKIPPED_TOOL_CALL;
  private tools: readonly BoundTool[] | undefined;

  protected abstract readonly output: z.ZodType<Output>;
  protected abstract readonly finalizeRequest: string;

  protected abstract instructions(request: Request, options: Options): string;

  protected abstract context(request: Request, options: Options): string;

  /**
   * The book the model writes this run's answer in, or `undefined` for an answer in the session's closing step or final
   * call. Called once at the start of every run, so a book is never shared between runs.
   */
  protected answerBook(_request: Request, _options: Options): AnswerBook<Output> | undefined {
    return undefined;
  }

  public constructor() {
    this.spec = harnessSpec(new.target);
  }

  private static unfinished(tool: string): string {
    return `${tool} did not finish before the time limit; give your final answer now`;
  }

  /**
   * What `work` gives, or `undefined` when `deadline` aborts first. `work` is not stopped then: it goes on, and what it
   * gives or throws later is dropped.
   */
  private static async inTime<T>(work: Promise<T>, deadline: AbortSignal): Promise<T | undefined> {
    let giveUp: () => void = () => {};

    const late = new Promise<undefined>((resolve) => {
      giveUp = () => resolve(undefined);
    });

    deadline.addEventListener("abort", giveUp, { once: true });

    if (deadline.aborted) giveUp();

    try {
      return await Promise.race([work, late]);
    } finally {
      deadline.removeEventListener("abort", giveUp);
    }
  }

  private async finalAnswer(
    session: LlmSession,
    reason: PartialReason | undefined,
    budget: Budget,
    log: HarnessLogger,
  ): Promise<FinalAnswer<Output>> {
    const closing = reason === undefined ? await session.closingAnswer(this.output) : undefined;

    if (closing?.ok === true) {
      return { source: "closing_step", outcome: { ok: true, value: closing.value, usage: [closing.usage] } };
    }

    if (closing !== undefined) log.info("closing step is no answer", { harness: this.spec.name, error: closing.error });

    const outcome = await session.finalize(this.finalizeRequest, this.output, AbortSignal.timeout(budget.finalizeMs()));

    return { source: "final_call", outcome };
  }

  private withBook(specs: readonly ToolSpec[], book: AnswerBook<Output>): readonly ToolSpec[] {
    for (const tool of book.tools) {
      if (specs.some((spec) => spec.name === tool.name)) {
        throw new Error(`the harness ${this.spec.name} has a tool and an answer tool both named ${tool.name}`);
      }
    }

    return [
      ...specs,
      ...book.tools.map((tool) => ({ name: tool.name, description: tool.description, input: tool.input, uses: [] })),
    ];
  }

  private bookAnswer(book: AnswerBook<Output>): FinalAnswer<Output> {
    const value = book.answer();

    if (value === undefined) {
      return {
        source: "answer_tools",
        outcome: {
          ok: false,
          kind: "invalid_output",
          error: "the model gave no answer with its answer tools",
          usage: [],
        },
      };
    }

    const checked = this.output.safeParse(value);

    if (!checked.success) {
      return {
        source: "answer_tools",
        outcome: {
          ok: false,
          kind: "invalid_output",
          error: `the answer book holds an answer outside the output schema: ${checked.error.message}`,
          usage: [],
        },
      };
    }

    return { source: "answer_tools", outcome: { ok: true, value: checked.data, usage: [] } };
  }

  public bind(tools: readonly BoundTool[]): void {
    if (this.tools !== undefined) throw new Error(`the harness ${this.spec.name} already has its tools`);

    this.tools = tools;
  }

  /** The harness's tools inside one run. */
  public toolbox(run: Run): Toolbox {
    this.tools ??= this.spec.tools.map((tool) => ({ spec: toolSpec(tool), handler: new tool() }));

    return new Toolbox(this.tools, run);
  }

  public async run(request: Request, options: Options): Promise<HarnessRun<Output>> {
    const { llm, log, limits, now } = options;
    const run = options.run ?? RunScope.find();

    if (run === undefined) {
      throw new Error(`the harness ${this.spec.name} ran outside a run; open a run or name one in its options`);
    }

    run.expectWorkflow(this.spec.name);
    run.throwFailure();

    const toolbox = this.toolbox(run);
    const book = this.answerBook(request, options);
    const instructions = this.instructions(request, options);
    const context = this.context(request, options);
    const budget = new Budget(limits, now);
    const usage = new UsageTally();

    const session = llm.start(
      book === undefined
        ? { instructions, context, tools: toolbox.specs, output: this.output }
        : { instructions, context, tools: this.withBook(toolbox.specs, book) },
    );

    if (typeof session.closingAnswer !== "function") {
      throw new Error(
        `the session of the model client ${llm.provider}/${llm.model} has no closingAnswer; a session that wraps another must forward it`,
      );
    }

    let reason: PartialReason | undefined = budget.beforeStep();
    let error: string | undefined;
    let thrown: RunFailure | undefined;
    let steps = 0;
    let modelSteps = 0;
    let lastStep = false;
    let stepStart = now();
    const halt = (): RunFailure | undefined => run.failure ?? thrown;

    if (reason === undefined) {
      const deadline = AbortSignal.timeout(budget.stepMs());
      let tools: ToolPhaseOutcome;

      try {
        tools = await session.runTools(
          {
            runTool: async (call) => {
              const halted = halt();

              if (halted !== undefined) throw halted.error;

              if (book?.has(call.name) === true) {
                const written = book.call(call.name, call.input);

                log.info("answer tool call", { harness: this.spec.name, tool: call.name, ok: written.ok });

                return written.ok
                  ? { id: call.id, name: call.name, output: written.output, isError: false }
                  : { id: call.id, name: call.name, output: written.error, isError: true };
              }

              const refused: PartialReason | undefined = reason ?? budget.takeToolCall();

              if (refused !== undefined) {
                reason = refused;

                return { id: call.id, name: call.name, output: this.skippedToolCall[refused], isError: true };
              }

              let result: ToolOutcome | undefined;

              try {
                result = await HarnessBase.inTime(toolbox.execute(call.name, call.input), deadline);
              } catch (failure) {
                thrown ??= { error: failure };

                throw failure;
              }

              if (result === undefined) {
                reason ??= "time_budget";

                log.warn("tool call timed out", {
                  harness: this.spec.name,
                  tool: call.name,
                  input: briefInput(call.input, HarnessBase.LOGGED_INPUT_CHARS),
                  calls: budget.toolCalls,
                });

                return { id: call.id, name: call.name, output: HarnessBase.unfinished(call.name), isError: true };
              }

              log.info("tool call", {
                harness: this.spec.name,
                tool: call.name,
                input: briefInput(call.input, HarnessBase.LOGGED_INPUT_CHARS),
                ok: result.ok,
                calls: budget.toolCalls,
              });

              return result.ok
                ? { id: call.id, name: call.name, output: result.output, isError: false }
                : { id: call.id, name: call.name, output: result.error, isError: true };
            },
            onRefusedCall: (call, refusal) => {
              if (book?.has(call.name) !== true) reason ??= budget.takeToolCall();

              log.warn("tool call refused", { tool: call.name, error: refusal });
            },
            onCutOffCall: (call) => {
              log.warn("tool call cut off", { tool: call.name });
            },
            shouldStop: () => {
              if (halt() !== undefined) return true;

              if (book?.complete() === true) return true;

              reason ??= budget.beforeStep();

              if (reason === "tool_call_budget" && book !== undefined && !lastStep) {
                lastStep = true;

                return false;
              }

              return reason !== undefined;
            },
            onUsage: (call) => {
              usage.add([call]);
              modelSteps++;

              const end = now();

              log.info("model step", {
                harness: this.spec.name,
                step: modelSteps,
                ms: end - stepStart,
                input_tokens: call.inputTokens,
                output_tokens: call.outputTokens,
                cache_read_tokens: call.cacheReadTokens,
                cache_write_tokens: call.cacheWriteTokens,
              });

              stepStart = end;
            },
          },
          deadline,
        );
      } catch (failure) {
        const halted = halt();

        throw halted === undefined ? failure : halted.error;
      }

      const halted = halt();

      if (halted !== undefined) throw halted.error;

      steps = tools.steps;

      if (!tools.ok) {
        reason = tools.kind === "aborted" ? "time_budget" : "model_error";
        error = tools.error;
        log.warn("model step failed", { kind: tools.kind, error: tools.error, steps });
      } else if (tools.cutOff === true && book !== undefined) {
        reason = "model_error";
        error = HarnessBase.CUT_OFF_REPLY;
        log.warn("model step cut off", { steps });
      }
    }

    if (reason !== undefined) log.warn("agent stopped early", { reason, steps, tool_calls: budget.toolCalls });

    const finalStart = now();
    const answer = book === undefined ? await this.finalAnswer(session, reason, budget, log) : this.bookAnswer(book);
    const final = answer.outcome;
    const finalTotals = new UsageTally(final.usage).totals;

    if (answer.source === "final_call") usage.add(final.usage);

    log.info("final answer", {
      harness: this.spec.name,
      source: answer.source,
      ok: final.ok,
      ms: now() - finalStart,
      attempts: finalTotals.calls,
      input_tokens: finalTotals.unknownCounts > 0 ? undefined : finalTotals.inputTokens,
      output_tokens: finalTotals.unknownCounts > 0 ? undefined : finalTotals.outputTokens,
      cache_read_tokens: finalTotals.unknownCounts > 0 ? undefined : finalTotals.cacheReadTokens,
      cache_write_tokens: finalTotals.unknownCounts > 0 ? undefined : finalTotals.cacheWriteTokens,
    });

    const counts = { toolCalls: budget.toolCalls, steps, usage: usage.calls, totals: usage.totals };

    if (!final.ok) {
      log.warn("final answer failed", { kind: final.kind, error: final.error });

      return {
        value: undefined,
        partialReason: reason ?? (final.kind === "aborted" ? "time_budget" : "model_error"),
        error: answer.source === "answer_tools" ? (error ?? final.error) : final.error,
        ...counts,
      };
    }

    return { value: final.value, partialReason: reason, error, ...counts };
  }
}
