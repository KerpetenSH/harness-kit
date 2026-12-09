import type { z } from "zod";
import { Budget } from "../budget/Budget.ts";
import type { PartialReason } from "../budget/types/budget.ts";
import { UsageTally } from "../budget/UsageTally.ts";
import { briefInput, sentChars } from "../harness-kit-utils.ts";
import type {
  CallUsage,
  LlmAdapter,
  LlmSession,
  LlmToolCall,
  LlmToolResult,
  SessionMessage,
  ToolPhaseHooks,
  ToolPhaseOutcome,
} from "../llm/types/llm.ts";
import type { Run } from "../run/Run.ts";
import { RunScope } from "../run/RunScope.ts";
import type { RunFailure } from "../run/types/run.ts";
import { toolSpec } from "../tool/Tool.decorator.ts";
import { Toolbox } from "../tool/Toolbox.ts";
import type { BoundTool, ToolOutcome, ToolSpec } from "../tool/types/tool.ts";
import { AssignmentLog } from "./AssignmentLog.ts";
import { ContextGauge } from "./ContextGauge.ts";
import { harnessSpec } from "./Harness.decorator.ts";
import { Notebook } from "./Notebook.ts";
import { SessionCompactor } from "./SessionCompactor.ts";
import type {
  Assignment,
  AssignmentRun,
  FinalAnswer,
  HarnessLogger,
  HarnessOptions,
  HarnessRun,
  HarnessSpec,
} from "./types/harness.ts";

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
 * `runWithNotes` runs the harness with a `Notebook` instead, and the answer is what the model wrote into it. A harness
 * that is only run this way declares neither `output` nor `finalizeRequest`, and `run` refuses it. The
 * session gets the notebook's three tools beside the harness's own and no answer format, and no closing answer or final
 * call is asked for, so every request of the session differs from the one before only by its new messages. A call of a
 * notebook tool takes nothing from the tool call budget and runs even after the budget is used up. When the tool call
 * budget runs out, the model gets one more step, in which only the notebook's tools run, so that it can write what it
 * has; a time budget that runs out or a model step that fails ends the run at once. A notebook that is full ends the
 * run after the model step that filled it, as a run the model ended: no further model call is made. A reply that ran
 * into the output limit before the model called a tool or finished it counts as a failed step, with the reason
 * `model_error`: with no final call to follow, taking it as the model's own ending would pass off a notebook the model
 * was still writing as complete. The run's `value` is the notes that are in the notebook when it returns, an empty
 * list for an empty notebook: whether they are enough is for the caller to judge, and the run's `partialReason` and
 * `error` say when and why it was cut short.
 *
 * A run with a notebook can be given `assignments` in its options: one session then does several pieces of work, one
 * after the other. The first assignment is sent with the context. An assignment ends when the model replies without a
 * tool call, when its tool call budget is used up, or, when it has a `key`, after the model step that wrote a note
 * under that key; the next one is then sent as a user message. The tool call budget holds for each assignment: one
 * that uses it up is cut as a run without assignments is, with one more step for the notebook, the next assignment
 * starts with the whole budget, and the run's `partialReason` is `tool_call_budget`. A time budget that runs out or a
 * model step that fails ends the run, and the assignments after the open one are never given. The run's `assignments`
 * say for each assignment that was given how it ended, how many tool calls and model steps it took, and which notes
 * were last written while it was open.
 *
 * With a `contextWindow` in its options a run compacts its session before it is full. After every model step the
 * harness takes the size of the session from the step's token counts and the tool results the step has not seen
 * (`ContextGauge`). When the next request would not leave the reserve of the window free, or the next assignment
 * would not fit, the harness asks the model for a summary under the headings of the run's `compaction`, in a call
 * without tools that sees the whole session, and puts the session together anew (`SessionCompactor`): the context, the
 * background of the open assignment, the assignment, a checkpoint and a line that tells the model to go on. The
 * checkpoint holds what the harness knows by itself, the summary, and the last steps of the session as plain text.
 * When the step also ended its assignment, the checkpoint stands between the next assignment's background and its
 * text instead. The background is the session's stable start: it keeps a prompt cache mark, so the requests after a
 * compaction read it from the cache.
 *
 * The summary calls are counted in the run's usage and not in its steps. A compaction that gives no checkpoint ends
 * the run with the reason `model_error`, and so does a session whose first request after a compaction leaves less
 * than the reserve free: what is kept does not fit the window, and compacting again would not help. A model step
 * without token counts cannot be measured: a warning says so once. A model step the provider refuses as too long is
 * answered with a compaction too, with or without a `contextWindow`, and the step is made again; a second refusal
 * right after that ends the run.
 *
 * An assignment that is `fresh` is given without a summary: the session is started anew with the context, the
 * assignment's background and its text, and no model call is made for it.
 *
 * A session must offer `send`, `summarize`, `restart` and `recent` for a run with assignments or a context window,
 * and the run is refused before the first model call when it does not.
 */
export abstract class HarnessBase<
  Request = unknown,
  Output = unknown,
  Options extends HarnessOptions = HarnessOptions,
> {
  private static readonly LOGGED_INPUT_CHARS = 200;

  private static readonly CUT_OFF_REPLY = "the model's reply was cut off at its output limit before it ended the run";

  private static readonly SESSION_METHODS = ["send", "summarize", "restart", "recent"] as const;

  private static readonly REFUSED_AGAIN = "the provider refused the session as too long again right after a compaction";

  private static readonly SKIPPED_TOOL_CALL: Readonly<Record<PartialReason, string>> = {
    tool_call_budget: "not run: the tool call budget is used up; give your final answer now",
    time_budget: "not run: the time budget is used up; give your final answer now",
    model_error: "not run: the run is ending; give your final answer now",
  };

  public readonly spec: HarnessSpec;
  protected readonly skippedToolCall: Readonly<Record<PartialReason, string>> = HarnessBase.SKIPPED_TOOL_CALL;
  private tools: readonly BoundTool[] | undefined;

  /** The format of the final answer. A harness that is only run with a notebook leaves it out. */
  protected readonly output?: z.ZodType<Output>;
  /** What the final call asks the model. A harness that is only run with a notebook leaves it out. */
  protected readonly finalizeRequest?: string;

  protected abstract instructions(request: Request, options: Options): string;

  protected abstract context(request: Request, options: Options): string;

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
    const output = this.finalOutput();
    const closing = reason === undefined ? await session.closingAnswer(output) : undefined;

    if (closing?.ok === true) {
      return { source: "closing_step", outcome: { ok: true, value: closing.value, usage: [closing.usage] } };
    }

    if (closing !== undefined) log.info("closing step is no answer", { harness: this.spec.name, error: closing.error });

    const outcome = await session.finalize(this.finalRequest(), output, AbortSignal.timeout(budget.finalizeMs()));

    return { source: "final_call", outcome };
  }

  private finalOutput(): z.ZodType<Output> {
    const output = this.output ?? (this.spec.output as z.ZodType<Output> | undefined);

    if (output === undefined) throw this.noFinalAnswer();

    return output;
  }

  private finalRequest(): string {
    const request = this.finalizeRequest ?? this.spec.finalizeRequest;

    if (request === undefined) throw this.noFinalAnswer();

    return request;
  }

  private noFinalAnswer(): Error {
    return new Error(
      `the harness ${this.spec.name} has no output and finalizeRequest, so it has no final answer; give it both, or run it with a notebook`,
    );
  }

  private withNotes<Note>(specs: readonly ToolSpec[], notes: Notebook<Note>): readonly ToolSpec[] {
    for (const tool of notes.tools) {
      if (specs.some((spec) => spec.name === tool.name)) {
        throw new Error(`the harness ${this.spec.name} has a tool named ${tool.name}, which is a notebook tool`);
      }
    }

    return [...specs, ...notes.tools];
  }

  /**
   * The session with the methods a compaction and an assignment need. A run that needs them refuses a session without
   * them; any other run goes on without, and then cannot recover from a request that is too long.
   */
  private resumable(session: LlmSession, llm: LlmAdapter, needed: boolean): Required<LlmSession> | undefined {
    const { send, summarize, restart, recent } = session;

    if (send !== undefined && summarize !== undefined && restart !== undefined && recent !== undefined) {
      return session as Required<LlmSession>;
    }

    if (!needed) return undefined;

    throw new Error(
      `the session of the model client ${llm.provider}/${llm.model} has no ${HarnessBase.SESSION_METHODS.join(", ")}; a run with assignments or a context window needs them, and a session that wraps another must forward them`,
    );
  }

  private contextWindow(options: Options): number | undefined {
    const window = options.contextWindow;

    if (window !== undefined && (!Number.isSafeInteger(window) || window < 1)) {
      throw new Error(`the context window of the harness ${this.spec.name} must be a positive whole number of tokens`);
    }

    return window;
  }

  /** The messages that give `assignment` to the model; its background is left out when `before` named the same one. */
  private handedOver(assignment: Assignment, before: Assignment | undefined): readonly SessionMessage[] {
    const { background, text } = assignment;

    return background === undefined || background === before?.background
      ? [{ text }]
      : [{ text: background, stable: true }, { text }];
  }

  /** The messages a session is started anew with: the background of `assignment` as its stable start, then `rest`. */
  private anew(assignment: Assignment | undefined, rest: readonly string[]): readonly SessionMessage[] {
    const background = assignment?.background;

    return [
      ...(background === undefined ? [] : [{ text: background, stable: true }]),
      ...rest.map((text) => ({ text })),
    ];
  }

  private chars(messages: readonly SessionMessage[]): number {
    return messages.reduce((sum, message) => sum + message.text.length, 0);
  }

  private answered<Note>(assignment: Assignment | undefined, notes: Notebook<Note> | undefined): boolean {
    return assignment?.key !== undefined && notes?.has(assignment.key) === true;
  }

  /**
   * The refusal of a notebook call that names another key: a note under another assignment's key belongs to work that
   * has ended or not begun, and when the open assignment declares a key it must use that key alone.
   */
  private takenKey(call: LlmToolCall, assignments: readonly Assignment[], open: number): ToolOutcome | undefined {
    if (call.name === Notebook.LIST) return undefined;

    const { input } = call;

    if (typeof input !== "object" || input === null || !("key" in input) || typeof input.key !== "string") {
      return undefined;
    }

    const { key } = input;
    const own = assignments[open]?.key;

    if (key === own) return undefined;

    if (assignments.some((assignment) => assignment.key === key)) {
      return {
        ok: false,
        error: `the key ${JSON.stringify(key)} belongs to other work, so a note under it cannot be written or removed now${own === undefined ? "" : `; the note of the work you are on has the key ${JSON.stringify(own)}`}`,
      };
    }

    if (own !== undefined) {
      return {
        ok: false,
        error: `the note of the work you are on must use the key ${JSON.stringify(own)}, not ${JSON.stringify(key)}`,
      };
    }

    return undefined;
  }

  private writtenKey<Note>(call: LlmToolCall, notes: Notebook<Note>): string | undefined {
    const { input } = call;

    if (typeof input !== "object" || input === null || !("key" in input) || typeof input.key !== "string") {
      return undefined;
    }

    return notes.has(input.key) ? input.key : undefined;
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

  /**
   * Runs the harness and takes its answer from the closing step or the final call. A harness without `output` and
   * `finalizeRequest` is refused before the first model call.
   */
  public async run(request: Request, options: Options): Promise<HarnessRun<Output>> {
    this.finalOutput();
    this.finalRequest();

    return this.drive<never>(request, options, undefined);
  }

  /**
   * Runs the harness with `notebook`: the model writes its answer into it with the notebook's tools, and the run's
   * `value` is the notes it holds at the end. Give every run a new notebook.
   */
  public async runWithNotes<Note>(
    request: Request,
    options: Options,
    notebook: Notebook<Note>,
  ): Promise<HarnessRun<Note[]>> {
    const run = await this.drive(request, options, notebook);

    return { ...run, value: notebook.values() };
  }

  private async drive<Note>(
    request: Request,
    options: Options,
    notes: Notebook<Note> | undefined,
  ): Promise<HarnessRun<Output>> {
    const { llm, limits, now } = options;
    const run = options.run ?? RunScope.find();

    if (run === undefined) {
      throw new Error(`the harness ${this.spec.name} ran outside a run; open a run or name one in its options`);
    }

    run.expectWorkflow(this.spec.name);
    run.throwFailure();

    const assignments = options.assignments ?? [];
    const log = new AssignmentLog(options.log, assignments[0]?.log);
    const window = this.contextWindow(options);

    if (notes === undefined && assignments.length > 0) {
      throw new Error(
        `the harness ${this.spec.name} got assignments in a run without a notebook; give them to runWithNotes`,
      );
    }

    const toolbox = this.toolbox(run);
    const instructions = this.instructions(request, options);
    const context = this.context(request, options);
    const budget = new Budget(limits, now);
    const usage = new UsageTally();

    const session = llm.start(
      notes === undefined
        ? { instructions, context, tools: toolbox.specs, output: this.finalOutput() }
        : { instructions, context, tools: this.withNotes(toolbox.specs, notes) },
    );

    if (typeof session.closingAnswer !== "function") {
      throw new Error(
        `the session of the model client ${llm.provider}/${llm.model} has no closingAnswer; a session that wraps another must forward it`,
      );
    }

    const live = this.resumable(session, llm, assignments.length > 0 || window !== undefined);
    const gauge = new ContextGauge(window);
    const compactor = new SessionCompactor(options.compaction, notes, window);

    let reason: PartialReason | undefined = budget.beforeStep();
    let cut: PartialReason | undefined;
    let partial: PartialReason | undefined;
    let error: string | undefined;
    let thrown: RunFailure | undefined;
    let steps = 0;
    let modelSteps = 0;
    let lastStep = false;
    let stopped = false;
    let open = 0;
    let compactDue = false;
    let compacted = false;
    let overAfterCompaction: number | undefined;
    let recovering = false;
    let compactions = 0;
    let uncounted = false;
    let stepStart = now();
    let failedStepUsage: CallUsage | undefined;
    const ended: Omit<AssignmentRun, "keys">[] = [];
    let opened = { toolCalls: 0, steps: 0 };
    const writtenIn = new Map<string, number>();
    const halt = (): RunFailure | undefined => run.failure ?? thrown;

    const take = (): PartialReason | undefined => {
      const refused = budget.takeToolCall();

      if (refused === "tool_call_budget") cut ??= refused;
      else if (refused !== undefined) reason ??= refused;

      return refused;
    };

    if (reason === undefined) {
      const deadline = AbortSignal.timeout(budget.stepMs());
      const first = assignments[0];

      if (first !== undefined) {
        for (const message of this.handedOver(first, undefined)) live?.send(message.text, message.stable);
      }

      const seen = (result: LlmToolResult): LlmToolResult => {
        gauge.add(sentChars(result.output));

        return result;
      };

      const hooks: ToolPhaseHooks = {
        runTool: async (call) => {
          const halted = halt();

          if (halted !== undefined) throw halted.error;

          if (notes?.offers(call.name) === true) {
            const taken = this.takenKey(call, assignments, open);
            const written: ToolOutcome = taken === undefined ? notes.call(call.name, call.input) : taken;

            log.info("notebook call", { harness: this.spec.name, tool: call.name, ok: written.ok });

            if (written.ok) {
              const key = this.writtenKey(call, notes);

              if (key !== undefined) writtenIn.set(key, open);
            }

            return seen(
              written.ok
                ? { id: call.id, name: call.name, output: written.output, isError: false }
                : { id: call.id, name: call.name, output: written.error, isError: true },
            );
          }

          const refused: PartialReason | undefined = reason ?? cut ?? take();

          if (refused !== undefined) {
            return seen({ id: call.id, name: call.name, output: this.skippedToolCall[refused], isError: true });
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

            return seen({ id: call.id, name: call.name, output: HarnessBase.unfinished(call.name), isError: true });
          }

          log.info("tool call", {
            harness: this.spec.name,
            tool: call.name,
            input: briefInput(call.input, HarnessBase.LOGGED_INPUT_CHARS),
            ok: result.ok,
            calls: budget.toolCalls,
          });

          return seen(
            result.ok
              ? { id: call.id, name: call.name, output: result.output, isError: false }
              : { id: call.id, name: call.name, output: result.error, isError: true },
          );
        },
        onRefusedCall: (call, refusal) => {
          if (notes?.offers(call.name) !== true && reason === undefined && cut === undefined) take();

          log.warn("tool call refused", { tool: call.name, error: refusal });
        },
        onCutOffCall: (call) => {
          log.warn("tool call cut off", { tool: call.name });
        },
        shouldStop: () => {
          stopped = true;

          if (halt() !== undefined) return true;

          if (notes?.full === true) return true;

          reason ??= budget.beforeStep();

          if (reason !== undefined) return true;

          if (this.answered(assignments[open], notes)) return true;

          if (compactDue || overAfterCompaction !== undefined) return true;

          if (cut !== undefined && notes !== undefined && !lastStep) {
            lastStep = true;
            stopped = false;

            return false;
          }

          if (cut !== undefined) return true;

          stopped = false;

          return false;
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

          if (!gauge.measure(call)) {
            if (window !== undefined && !uncounted) {
              log.warn("model step without token counts, so the size of the session is not known", {
                harness: this.spec.name,
              });

              uncounted = true;
            }

            return;
          }

          if (compacted && gauge.over(call.inputTokens)) {
            overAfterCompaction = call.inputTokens;
          } else if (gauge.full()) {
            compactDue = true;
          }

          compacted = false;
        },
        onStepError: (call) => {
          failedStepUsage = call;
        },
      };

      for (;;) {
        let tools: ToolPhaseOutcome;

        stopped = false;
        failedStepUsage = undefined;

        try {
          tools = await session.runTools(hooks, deadline);
        } catch (failure) {
          const halted = halt();

          throw halted === undefined ? failure : halted.error;
        }

        const halted = halt();

        if (halted !== undefined) throw halted.error;

        steps += tools.steps;

        if (tools.ok || tools.steps > 1) recovering = false;

        const refused: boolean = !tools.ok && tools.kind === "context_overflow" && live !== undefined && !recovering;

        if (!tools.ok && !refused) {
          if (failedStepUsage !== undefined) usage.add([failedStepUsage]);

          reason = tools.kind === "aborted" ? "time_budget" : "model_error";
          error = tools.kind === "context_overflow" && recovering ? HarnessBase.REFUSED_AGAIN : tools.error;
          log.warn("model step failed", { kind: tools.kind, error: tools.error, steps });

          break;
        }

        if (!tools.ok) log.warn("model step refused as too long", { harness: this.spec.name, error: tools.error });

        if (tools.ok && tools.cutOff === true && notes !== undefined) {
          reason = "model_error";
          error = HarnessBase.CUT_OFF_REPLY;
          log.warn("model step cut off", { steps });

          break;
        }

        if (reason !== undefined || notes?.full === true) break;

        const assignment = assignments[open];
        const cutEnded = cut !== undefined && (notes === undefined || lastStep);
        const over = !refused && (!stopped || cutEnded || this.answered(assignment, notes));
        const next = over ? assignments[open + 1] : undefined;

        if (over) {
          partial ??= cut;

          if (assignment !== undefined) {
            ended.push({
              partialReason: cut,
              toolCalls: budget.toolCalls - opened.toolCalls,
              steps: steps - opened.steps,
            });
          }

          if (next === undefined) {
            overAfterCompaction = undefined;

            break;
          }
        }

        if (overAfterCompaction !== undefined) {
          if (next?.fresh === true) {
            overAfterCompaction = undefined;
          } else {
            reason = "model_error";
            error = `the session holds ${overAfterCompaction} tokens right after a compaction, which does not leave the reserve of the context window of ${window} tokens free`;
            log.warn("model step failed", { kind: "model_error", error, steps });

            break;
          }
        }

        const handed = next === undefined ? [] : this.handedOver(next, assignment);

        if (live !== undefined && next?.fresh === true) {
          live.restart(this.anew(next, [next.text]));
          compactor.forget();
          gauge.clear();
          compactDue = false;
          compacted = false;
        } else if (live !== undefined && (refused || compactDue || gauge.full(this.chars(handed)))) {
          const held = gauge.held;
          const made = await compactor.checkpoint(live, deadline, refused);

          usage.add(made.usage);

          if (!made.ok) {
            reason = made.kind === "aborted" ? "time_budget" : "model_error";
            error = `the session could not be compacted: ${made.error}`;
            log.warn("compaction failed", { harness: this.spec.name, kind: made.kind, error: made.error });

            break;
          }

          const kept = assignment === undefined ? [] : [assignment.text];

          live.restart(
            next === undefined
              ? this.anew(assignment, [...kept, made.checkpoint, SessionCompactor.GO_ON])
              : this.anew(next, [made.checkpoint, next.text]),
          );

          gauge.clear();
          compactions++;
          compactDue = false;
          compacted = true;
          recovering = refused;

          if (!over && cut !== undefined && notes !== undefined && !lastStep) lastStep = true;

          log.info("session compacted", {
            harness: this.spec.name,
            compactions,
            cause: refused ? "refused" : "size",
            held_tokens: held,
            shrink: made.shrink,
            summary_calls: made.usage.length,
            input_tokens: made.usage.at(-1)?.inputTokens,
            output_tokens: made.usage.at(-1)?.outputTokens,
          });
        } else {
          for (const message of handed) live?.send(message.text, message.stable);
        }

        if (over) {
          open++;
          log.open = assignments[open]?.log;
          cut = undefined;
          lastStep = false;
          budget.renew();
          opened = { toolCalls: budget.toolCalls, steps };
        }
      }
    }

    if (assignments[open] !== undefined && ended.length === open) {
      ended.push({
        partialReason: reason ?? cut,
        toolCalls: budget.toolCalls - opened.toolCalls,
        steps: steps - opened.steps,
      });
    }

    reason ??= partial ?? cut;

    const outcomes: AssignmentRun[] = ended.map((end, index) => ({
      ...end,
      keys: [...writtenIn].filter(([key, at]) => at === index && notes?.has(key) === true).map(([key]) => key),
    }));

    if (reason !== undefined) log.warn("agent stopped early", { reason, steps, tool_calls: budget.toolCalls });

    log.open = undefined;

    if (notes !== undefined) {
      log.info("notebook read", { harness: this.spec.name, notes: notes.size, partial: reason });

      return {
        value: undefined,
        partialReason: reason,
        error,
        toolCalls: budget.toolCalls,
        steps,
        usage: usage.calls,
        totals: usage.totals,
        assignments: outcomes,
        compactions,
      };
    }

    let finalizedCompacted = false;

    if (live !== undefined && compactDue && budget.finalizeMs() > 0) {
      const held = gauge.held;
      const made = await compactor.checkpoint(live, AbortSignal.timeout(budget.finalizeMs()), false);

      usage.add(made.usage);
      finalizedCompacted = true;

      if (made.ok) {
        live.restart(this.anew(undefined, [made.checkpoint, SessionCompactor.GO_ON]));
        compactions++;
        compactDue = false;

        log.info("session compacted", {
          harness: this.spec.name,
          compactions,
          cause: "size",
          held_tokens: held,
          shrink: made.shrink,
          summary_calls: made.usage.length,
          input_tokens: made.usage.at(-1)?.inputTokens,
          output_tokens: made.usage.at(-1)?.outputTokens,
        });
      } else {
        log.warn("compaction failed", { harness: this.spec.name, kind: made.kind, error: made.error });
      }
    }

    const finalStart = now();
    let answer = await this.finalAnswer(session, reason, budget, log);

    if (
      !answer.outcome.ok &&
      answer.outcome.kind === "context_overflow" &&
      live !== undefined &&
      !finalizedCompacted &&
      budget.finalizeMs() > 0
    ) {
      const held = gauge.held;
      const made = await compactor.checkpoint(live, AbortSignal.timeout(budget.finalizeMs()), true);

      usage.add(made.usage);

      if (made.ok) {
        if (answer.source === "final_call") {
          usage.add(answer.outcome.usage.filter((call) => call.inputTokens !== undefined));
        }

        live.restart(this.anew(undefined, [made.checkpoint, SessionCompactor.GO_ON]));
        compactions++;

        log.info("session compacted", {
          harness: this.spec.name,
          compactions,
          cause: "refused",
          held_tokens: held,
          shrink: made.shrink,
          summary_calls: made.usage.length,
          input_tokens: made.usage.at(-1)?.inputTokens,
          output_tokens: made.usage.at(-1)?.outputTokens,
        });

        answer = await this.finalAnswer(session, reason, budget, log);
      } else {
        log.warn("compaction failed", { harness: this.spec.name, kind: made.kind, error: made.error });
      }
    }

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

    const counts = {
      toolCalls: budget.toolCalls,
      steps,
      usage: usage.calls,
      totals: usage.totals,
      assignments: outcomes,
      compactions,
    };

    if (!final.ok) {
      log.warn("final answer failed", { kind: final.kind, error: final.error });

      return {
        value: undefined,
        partialReason: reason ?? (final.kind === "aborted" ? "time_budget" : "model_error"),
        error: final.error,
        ...counts,
      };
    }

    return { value: final.value, partialReason: reason, error, ...counts };
  }
}
