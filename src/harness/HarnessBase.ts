import { ComponentConstants, getChainedTypedMetadata } from "@asenajs/ioc";
import type { z } from "zod";
import { Budget } from "../budget/Budget.ts";
import { onTheClock } from "../budget/budget-utils.ts";
import { DeadlineClock } from "../budget/DeadlineClock.ts";
import type { PartialReason } from "../budget/types/budget.ts";
import { UsageTally } from "../budget/UsageTally.ts";
import { capabilitySpec } from "../capability/Capability.decorator.ts";
import { briefInput, sentChars } from "../harness-kit-utils.ts";
import type {
  CallUsage,
  LlmAdapter,
  LlmSession,
  LlmToolCall,
  LlmToolResult,
  ResumableSession,
  SessionMessage,
  ToolPhaseHooks,
  ToolPhaseOutcome,
} from "../llm/types/llm.ts";
import { UnmarkedClassError } from "../metadata/UnmarkedClassError.ts";
import { PermissionError } from "../permission/PermissionError.ts";
import type { Run } from "../run/Run.ts";
import { RunScope } from "../run/RunScope.ts";
import type { RunFailure } from "../run/types/run.ts";
import { InterceptorChain } from "../tool/InterceptorChain.ts";
import { toolSpec } from "../tool/Tool.decorator.ts";
import { Toolbox } from "../tool/Toolbox.ts";
import type { BoundTool, InterceptedCall, ToolClass, ToolOutcome, ToolSpec } from "../tool/types/tool.ts";
import { usedPermission } from "../wiring/wiring-utils.ts";
import { AssignmentLog } from "./AssignmentLog.ts";
import { ContextGauge } from "./ContextGauge.ts";
import { Conversation } from "./Conversation.ts";
import { EventListeners } from "./EventListeners.ts";
import { harnessSpec } from "./Harness.decorator.ts";
import { Notebook } from "./Notebook.ts";
import { SessionCompactor } from "./SessionCompactor.ts";
import type {
  AddedTools,
  Assignment,
  AssignmentRun,
  ConversationOptions,
  DrivenRun,
  FinalAnswer,
  HarnessLogger,
  HarnessOptions,
  HarnessRun,
  HarnessSpec,
  HeldSession,
  MadeCheckpoint,
  OpenTurn,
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
 * budget runs out, repository tools are refused and the model enters a drain phase in which only the notebook's tools
 * run until the model replies without a tool call, attempts another repository tool, hits the drain step cap, or stops
 * making notebook progress; a time budget that runs out or a model step that fails ends the run at once. A notebook
 * that is full ends the run after the model step that filled it, as a run the model ended: no further model call is
 * made. A reply that ran into the output limit before the model called a tool or finished it counts as a failed step,
 * with the reason `model_error`: with no final call to follow, taking it as the model's own ending would pass off a
 * notebook the model was still writing as complete. The run's `value` is the notes that are in the notebook when it
 * returns, an empty list for an empty notebook: whether they are enough is for the caller to judge, and the run's
 * `partialReason` and `error` say when and why it was cut short.
 *
 * A run with a notebook can be given `assignments` in its options: one session then does several pieces of work, one
 * after the other. The first assignment is sent with the context. An assignment ends when the model replies without a
 * tool call, when its tool call budget is used up and its notebook drain finishes, or, when it has a `key`, after the
 * model step that wrote a note under that key; the next one is then sent as a user message. The tool call budget holds
 * for each assignment: one that uses it up is cut as a run without assignments is, draining the notebook before moving
 * on, the next assignment starts with the whole budget, and the run's `partialReason` is `tool_call_budget`. A time
 * budget that runs out or a model step that fails ends the run, and the assignments after the open one are never given.
 * The run's `assignments` say for each assignment that was given how it ended, how many tool calls and model steps it
 * took, and which notes were last written while it was open.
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

  private static readonly MAX_DRAIN_STEPS = 20;

  private static readonly MAX_DRAIN_IDLE_STEPS = 2;

  private static readonly CUT_OFF_REPLY = "the model's reply was cut off at its output limit before it ended the run";

  private static readonly SESSION_METHODS = ["send", "summarize", "restart", "recent"] as const;

  private static readonly REFUSED_AGAIN = "the provider refused the session as too long again right after a compaction";

  private static readonly CLOSING_REQUEST =
    "You cannot call a tool any more in this turn. Write your reply now: what you did, what you found and what is left.";

  private static readonly SKIPPED_TOOL_CALL: Readonly<Record<PartialReason, string>> = {
    tool_call_budget: "not run: the tool call budget is used up; give your final answer now",
    time_budget: "not run: the time budget is used up; give your final answer now",
    model_error: "not run: the run is ending; give your final answer now",
    cancelled: "not run: the run was cancelled",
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

  private static interrupted(tool: string): string {
    return `the run was cancelled while ${tool} was running; it may have done part of its work`;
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
    signal: AbortSignal,
    log: HarnessLogger,
  ): Promise<FinalAnswer<Output>> {
    const output = this.finalOutput();
    const closing = reason === undefined ? await session.closingAnswer(output) : undefined;

    if (closing?.ok === true) {
      return { source: "closing_step", outcome: { ok: true, value: closing.value, usage: [closing.usage] } };
    }

    if (closing !== undefined) log.info("closing step is no answer", { harness: this.spec.name, error: closing.error });

    const outcome = await session.finalize(this.finalRequest(), output, signal);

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
  private resumable(
    session: LlmSession,
    llm: LlmAdapter,
    needed: boolean,
    needs = "a run with assignments or a context window needs",
  ): ResumableSession | undefined {
    const { send, summarize, restart, recent } = session;

    if (send !== undefined && summarize !== undefined && restart !== undefined && recent !== undefined) {
      return session as ResumableSession;
    }

    if (!needed) return undefined;

    throw new Error(
      `the session of the model client ${llm.provider}/${llm.model} has no ${HarnessBase.SESSION_METHODS.join(", ")}; ${needs} them, and a session that wraps another must forward them`,
    );
  }

  private started<Note>(
    request: Request,
    options: Options,
    notes: Notebook<Note> | undefined,
    text: boolean,
    turn: OpenTurn | undefined,
    toolbox: Toolbox,
    window: number | undefined,
  ): HeldSession {
    const { llm } = options;
    const instructions = this.instructions(request, options);
    const context = this.context(request, options);
    const tools = notes === undefined ? toolbox.specs : this.withNotes(toolbox.specs, notes);
    const record = turn?.record;

    const session = llm.start({
      instructions,
      context,
      tools,
      ...(notes === undefined && !text ? { output: this.finalOutput() } : {}),
      ...(record === undefined ? {} : { record }),
    });

    if (typeof session.closingAnswer !== "function") {
      throw new Error(
        `the session of the model client ${llm.provider}/${llm.model} has no closingAnswer; a session that wraps another must forward it`,
      );
    }

    if (record !== undefined && session.record === undefined) {
      throw new Error(
        `the session of the model client ${llm.provider}/${llm.model} has no record, so it cannot go on from a transcript`,
      );
    }

    const assigned = (options.assignments ?? []).length > 0;

    return {
      session,
      live:
        turn === undefined
          ? this.resumable(session, llm, assigned || window !== undefined)
          : this.resumable(session, llm, true, "a conversation needs"),
      gauge: new ContextGauge(window),
      compactor: new SessionCompactor<never>(options.compaction, notes as Notebook<never> | undefined, window),
      compactDue: false,
      offered: toolbox.specs.map((spec) => spec.name),
    };
  }

  private closingRequest(): string {
    return this.finalizeRequest ?? this.spec.finalizeRequest ?? HarnessBase.CLOSING_REQUEST;
  }

  private logCompaction(
    log: HarnessLogger,
    compactions: number,
    cause: "refused" | "size",
    held: number | undefined,
    made: MadeCheckpoint,
  ): void {
    log.info("session compacted", {
      harness: this.spec.name,
      compactions,
      cause,
      held_tokens: held,
      shrink: made.shrink,
      summary_calls: made.usage.length,
      input_tokens: made.usage.at(-1)?.inputTokens,
      output_tokens: made.usage.at(-1)?.outputTokens,
    });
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

  /** The harness's tools inside one run; with `toolsByGrant`, without those the run's grant hides. */
  public toolbox(run: Run): Toolbox {
    return new Toolbox(
      this.bound().filter((tool) => !this.hides(tool.spec, run)),
      run,
    );
  }

  private runToolbox(run: Run, added: readonly BoundTool[]): Toolbox {
    if (added.length === 0) return this.toolbox(run);

    return new Toolbox([...this.bound().filter((tool) => !this.hides(tool.spec, run)), ...added], run);
  }

  private bound(): readonly BoundTool[] {
    this.tools ??= this.spec.tools.map((tool) => ({ spec: toolSpec(tool), handler: new tool() }));

    return this.tools;
  }

  /**
   * The tools given to one run, checked before the first model call as the application checks the own tools at its
   * start: each is a tool, its name is the only one of the run, and the run gives and reaches its capabilities. Only
   * the offered ones are made; the names of the hidden ones come back beside them.
   */
  private added<Note>(tools: readonly ToolClass[], run: Run, notes: Notebook<Note> | undefined): AddedTools {
    const own = new Set(this.bound().map((tool) => tool.spec.name));
    const noted = new Set((notes?.tools ?? []).map((tool) => tool.name));
    const named = new Set<string>();
    const offered: BoundTool[] = [];
    const hidden: string[] = [];

    for (const tool of tools) {
      const spec = this.addedSpec(tool);
      const { name } = spec;
      const taken = own.has(name) ? "one of its own tools" : noted.has(name) ? "a notebook tool" : undefined;

      if (taken !== undefined) {
        throw new Error(`the harness ${this.spec.name} got the tool ${name} for its run, a name ${taken} has`);
      }

      if (named.has(name)) throw new Error(`the harness ${this.spec.name} got two tools named ${name} for its run`);

      named.add(name);
      this.addedClass(tool, spec);

      if (this.hides(spec, run)) {
        hidden.push(name);
        continue;
      }

      this.addedUses(spec, run);
      offered.push({ spec, handler: new tool() });
    }

    return { offered, hidden };
  }

  private addedClass(tool: ToolClass, spec: ToolSpec): void {
    const injected = Object.keys(getChainedTypedMetadata<object>(ComponentConstants.DependencyKey, tool) ?? {});

    if (injected.length > 0) {
      throw new Error(
        `the harness ${this.spec.name} got the tool ${spec.name} for its run, which has the injected field ${injected.join(", ")}; a run tool is made with new, so it cannot have injected fields: use uses, or make it with defineTool`,
      );
    }

    for (const use of spec.uses) {
      const checked = usedPermission(spec.name, use);

      if ("problem" in checked) {
        throw new Error(`the harness ${this.spec.name} cannot run its tool ${spec.name}: ${checked.problem}`);
      }
    }
  }

  private addedSpec(tool: ToolClass): ToolSpec {
    try {
      return toolSpec(tool);
    } catch (error) {
      if (!(error instanceof UnmarkedClassError)) throw error;

      throw new Error(
        `the harness ${this.spec.name} got ${typeof tool === "function" ? tool.name : String(tool)} in the tools of its run, which is no tool; mark it with @Tool or make it with defineTool`,
      );
    }
  }

  private addedUses(spec: ToolSpec, run: Run): void {
    const cannot = `the harness ${this.spec.name} cannot run its tool ${spec.name}`;

    for (const use of spec.uses) {
      const capability = capabilitySpec(use.capability);

      if (!run.gives(use.capability)) {
        if (!use.required) continue;

        throw new PermissionError(
          `${cannot}: it needs the capability ${capability.name}, whose permission ${capability.permission} the permission group ${JSON.stringify(run.grant.group)} does not give`,
        );
      }

      if (!run.reaches(use.capability)) {
        throw new Error(
          `${cannot}: it uses the capability ${capability.name}, which this run can neither build nor was given; register it in the container or give it to the run`,
        );
      }
    }
  }

  private hides(spec: ToolSpec, run: Run): boolean {
    if (this.spec.toolsByGrant !== true) return false;

    return spec.uses.some((use) => use.required && !run.gives(use.capability));
  }

  private retool(held: HeldSession, toolbox: Toolbox, llm: LlmAdapter): void {
    const offered = toolbox.specs.map((spec) => spec.name);

    if (offered.join() === held.offered.join()) return;

    if (held.session.retool === undefined) {
      throw new Error(
        `the session of the model client ${llm.provider}/${llm.model} has no retool, so the tools of a conversation cannot follow the permission group of its turns`,
      );
    }

    held.session.retool(toolbox.specs);
    held.offered = offered;
  }

  /**
   * Runs the harness and takes its answer from the closing step or the final call. A harness without `output` and
   * `finalizeRequest` is refused before the first model call.
   */
  public async run(request: Request, options: Options): Promise<HarnessRun<Output>> {
    this.finalOutput();
    this.finalRequest();

    const driven = await this.drive<never>(request, options, undefined, false, undefined);

    return driven.run as HarnessRun<Output>;
  }

  /**
   * Runs the harness for a reply in plain text: `value` is the text the model ended the tool phase with, without a
   * final call. When a budget cut the tool phase first, the model is asked once for its reply without a tool call.
   */
  public async runText(request: Request, options: Options): Promise<HarnessRun<string>> {
    const driven = await this.drive<never>(request, options, undefined, true, undefined);

    return driven.run as HarnessRun<string>;
  }

  /**
   * Opens a conversation: `send` answers one message after the other in one session, each as `runText` answers a
   * request. A `transcript` in the options goes on from an earlier conversation with this harness. Its `tools` are
   * taken once, here, for every turn.
   */
  public open(request: Request, options: ConversationOptions<Options>): Conversation {
    const { transcript } = options;

    if (transcript !== undefined && transcript.harness !== this.spec.name) {
      throw new Error(
        `the transcript is of a conversation with the harness ${transcript.harness}, not with ${this.spec.name}`,
      );
    }

    const tools = [...(options.tools ?? [])];

    return new Conversation(
      this.spec.name,
      async (turn, turnOptions) => {
        const merged = { ...options, ...turnOptions, interceptors: options.interceptors, tools } as unknown as Options;
        const driven = await this.drive<never>(request, merged, undefined, true, turn);

        return { run: driven.run as HarnessRun<string>, held: driven.held };
      },
      transcript,
    );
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
    const driven = await this.drive(request, options, notebook, false, undefined);

    return { ...driven.run, value: notebook.values() };
  }

  private async drive<Note>(
    request: Request,
    options: Options,
    notes: Notebook<Note> | undefined,
    text: boolean,
    turn: OpenTurn | undefined,
  ): Promise<DrivenRun> {
    const clock = new DeadlineClock(options.now);

    try {
      return await this.driven(request, options, notes, text, turn, clock);
    } finally {
      clock.close();
    }
  }

  private async driven<Note>(
    request: Request,
    options: Options,
    notes: Notebook<Note> | undefined,
    text: boolean,
    turn: OpenTurn | undefined,
    clock: DeadlineClock,
  ): Promise<DrivenRun> {
    const { limits, now, signal } = options;
    const chain = new InterceptorChain(options.interceptors === undefined ? [] : options.interceptors);
    const run = options.run ?? RunScope.find();

    if (run === undefined) {
      throw new Error(`the harness ${this.spec.name} ran outside a run; open a run or name one in its options`);
    }

    run.expectWorkflow(this.spec.name);
    run.throwFailure();

    const assignments: readonly Assignment[] =
      turn === undefined ? (options.assignments ?? []) : [{ text: turn.message }];

    const log = new AssignmentLog(options.log, assignments[0]?.log);
    const window = this.contextWindow(options);

    if (notes === undefined && turn === undefined && assignments.length > 0) {
      throw new Error(
        `the harness ${this.spec.name} got assignments in a run without a notebook; give them to runWithNotes`,
      );
    }

    const added = this.added(options.tools ?? [], run, notes);
    const toolbox = this.runToolbox(run, added.offered);

    const hidden = [
      ...this.bound()
        .filter((tool) => this.hides(tool.spec, run))
        .map((tool) => tool.spec.name),
      ...added.hidden,
    ];

    if (hidden.length > 0) {
      log.info("tools hidden", {
        harness: this.spec.name,
        group: run.grant.group,
        tools: hidden.join(", "),
      });
    }

    const budget = new Budget(limits, clock.now);
    const usage = new UsageTally();
    const held = turn?.held ?? this.started(request, options, notes, text, turn, toolbox, window);

    this.retool(held, toolbox, options.llm);

    const { session, live, gauge, compactor } = held;
    const cancelled = (): boolean => signal?.aborted === true;
    const cutBy = (): PartialReason => (cancelled() ? "cancelled" : "time_budget");

    const until = (at: number): AbortSignal => {
      const reached = clock.deadline(at);

      return signal === undefined ? reached : AbortSignal.any([reached, signal]);
    };

    let reason: PartialReason | undefined = cancelled() ? "cancelled" : budget.beforeStep();
    let cut: PartialReason | undefined;
    let partial: PartialReason | undefined;
    let error: string | undefined;
    let thrown: RunFailure | undefined;
    let steps = 0;
    let modelSteps = 0;
    let draining = false;
    let drainSteps = 0;
    let drainIdleSteps = 0;
    let cutStopped = false;
    let stepNotebookWrote = false;
    let stepRefusedTool = false;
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
    let said: string | undefined;
    let saidCutOff = false;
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

    const tell = (event: () => void): void => {
      try {
        event();
      } catch (failure) {
        thrown ??= { error: failure };

        throw failure;
      }
    };

    const events = new EventListeners(options.events, this.spec.name, log);

    const opens = (index: number): void => {
      const assignment = turn === undefined ? assignments[index] : undefined;

      if (assignment === undefined) return;

      tell(() => events.assignment(assignment, index));

      const halted = halt();

      if (halted !== undefined) throw halted.error;
    };

    const listen = events.streams ? (delta: string): void => tell(() => events.text(delta)) : undefined;
    const deadline = until(limits.stepDeadline);

    if (reason === undefined && turn !== undefined && live !== undefined) {
      if (held.compactDue || gauge.full(turn.message.length)) {
        const before = gauge.held;
        const made = await compactor.checkpoint(live, deadline, false);

        usage.add(made.usage);

        if (made.ok) {
          live.restart(this.anew(undefined, [made.checkpoint]));
          gauge.clear();
          compactions++;
          compacted = true;
          this.logCompaction(log, compactions, "size", before, made);
        } else {
          reason = made.kind === "aborted" ? cutBy() : "model_error";
          error = `the session could not be compacted: ${made.error}`;
          log.warn("compaction failed", { harness: this.spec.name, kind: made.kind, error: made.error });
        }
      }

      held.compactDue = false;
    }

    if (reason === undefined) {
      const first = assignments[0];

      if (first !== undefined) {
        for (const message of this.handedOver(first, undefined)) live?.send(message.text, message.stable);
      }

      const seen = (result: LlmToolResult): LlmToolResult => {
        gauge.add(sentChars(result.output));

        return result;
      };

      const answer = async (call: LlmToolCall): Promise<LlmToolResult> => {
        if (notes?.offers(call.name) === true) {
          const taken = this.takenKey(call, assignments, open);
          const written: ToolOutcome = taken === undefined ? notes.call(call.name, call.input) : taken;

          log.info("notebook call", { harness: this.spec.name, tool: call.name, ok: written.ok });

          if (written.ok) {
            if (call.name === Notebook.WRITE || call.name === Notebook.REMOVE) stepNotebookWrote = true;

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
          stepRefusedTool = true;

          log.info("tool call skipped", {
            harness: this.spec.name,
            tool: call.name,
            reason: refused,
            calls: budget.toolCalls,
          });

          return seen({ id: call.id, name: call.name, output: this.skippedToolCall[refused], isError: true });
        }

        const context = { signal: deadline };
        let passed: InterceptedCall | undefined;

        try {
          passed = await HarnessBase.inTime(
            onTheClock(clock, () =>
              chain.pass(call, context, (given) => toolbox.execute(given.name, given.input, deadline)),
            ),
            deadline,
          );
        } catch (failure) {
          thrown ??= { error: failure };

          throw failure;
        }

        if (passed === undefined) {
          const stopped = cancelled();

          reason ??= cutBy();

          log.warn(stopped ? "tool call cancelled" : "tool call timed out", {
            harness: this.spec.name,
            tool: call.name,
            input: briefInput(call.input, HarnessBase.LOGGED_INPUT_CHARS),
            calls: budget.toolCalls,
          });

          return seen({
            id: call.id,
            name: call.name,
            output: stopped ? HarnessBase.interrupted(call.name) : HarnessBase.unfinished(call.name),
            isError: true,
          });
        }

        const { result, deniedBy, rewrittenBy } = passed;

        if (deniedBy !== undefined) {
          log.warn("tool call denied", {
            harness: this.spec.name,
            tool: call.name,
            input: briefInput(call.input, HarnessBase.LOGGED_INPUT_CHARS),
            interceptor: deniedBy,
            calls: budget.toolCalls,
            ...(rewrittenBy.length === 0 ? {} : { rewritten_by: rewrittenBy.join(", ") }),
          });

          return seen(result);
        }

        log.info("tool call", {
          harness: this.spec.name,
          tool: call.name,
          input: briefInput(call.input, HarnessBase.LOGGED_INPUT_CHARS),
          ok: !result.isError,
          calls: budget.toolCalls,
          ...(rewrittenBy.length === 0 ? {} : { rewritten_by: rewrittenBy.join(", ") }),
        });

        return seen(result);
      };

      const hooks: ToolPhaseHooks = {
        runTool: async (call) => {
          const halted = halt();

          if (halted !== undefined) throw halted.error;

          tell(() => events.toolStart(call));

          const result = await answer(call);

          tell(() => events.toolEnd(call, result));

          return result;
        },
        ...(listen === undefined ? {} : { onText: listen }),
        onRefusedCall: (call, refusal) => {
          if (notes?.offers(call.name) !== true) {
            stepRefusedTool = true;

            if (reason === undefined && cut === undefined) take();
          }

          log.warn("tool call refused", { tool: call.name, error: refusal });
        },
        onCutOffCall: (call) => {
          log.warn("tool call cut off", { tool: call.name });
        },
        shouldStop: () => {
          const wroteNote = stepNotebookWrote;
          const refusedTool = stepRefusedTool;

          stepNotebookWrote = false;
          stepRefusedTool = false;
          stopped = true;
          cutStopped = false;

          if (halt() !== undefined) return true;

          if (notes?.full === true) return true;

          reason ??= cancelled() ? "cancelled" : budget.beforeStep();

          if (reason !== undefined) return true;

          if (this.answered(assignments[open], notes)) return true;

          if (compactDue || overAfterCompaction !== undefined) return true;

          if (cut !== undefined && notes !== undefined) {
            if (!draining) {
              draining = true;
              drainSteps = 0;
              drainIdleSteps = 0;
              stopped = false;

              return false;
            }

            drainSteps++;

            if (!refusedTool && drainSteps < HarnessBase.MAX_DRAIN_STEPS) {
              drainIdleSteps = wroteNote ? 0 : drainIdleSteps + 1;

              if (drainIdleSteps < HarnessBase.MAX_DRAIN_IDLE_STEPS) {
                stopped = false;

                return false;
              }
            }
          }

          if (cut !== undefined) {
            cutStopped = true;

            return true;
          }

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

          tell(() => events.step(call));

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

      opens(open);

      for (;;) {
        let tools: ToolPhaseOutcome;

        stopped = false;
        cutStopped = false;
        stepNotebookWrote = false;
        stepRefusedTool = false;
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
        said = tools.ok ? tools.text : undefined;
        saidCutOff = tools.ok && tools.cutOff === true;

        if (tools.ok || tools.steps > 1) recovering = false;

        const refused: boolean = !tools.ok && tools.kind === "context_overflow" && live !== undefined && !recovering;

        if (!tools.ok && !refused) {
          if (failedStepUsage !== undefined) usage.add([failedStepUsage]);

          reason = tools.kind === "aborted" ? cutBy() : "model_error";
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
        const over = !refused && (!stopped || cutStopped || this.answered(assignment, notes));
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
            reason = made.kind === "aborted" ? cutBy() : "model_error";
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

          if (!over && cut !== undefined && notes !== undefined && !draining) {
            draining = true;
            drainSteps = 0;
            drainIdleSteps = 0;
          }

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
          draining = false;
          drainSteps = 0;
          drainIdleSteps = 0;
          cutStopped = false;
          stepNotebookWrote = false;
          stepRefusedTool = false;
          budget.renew();
          opened = { toolCalls: budget.toolCalls, steps };
          opens(open);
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
    held.compactDue = compactDue;

    if (notes !== undefined) {
      log.info("notebook read", { harness: this.spec.name, notes: notes.size, partial: reason });

      return {
        held,
        run: {
          value: undefined,
          partialReason: reason,
          error,
          toolCalls: budget.toolCalls,
          steps,
          usage: usage.calls,
          totals: usage.totals,
          assignments: outcomes,
          compactions,
        },
      };
    }

    if (text) {
      let value = said;
      let source = "closing_step";

      if (said !== undefined && saidCutOff) {
        reason ??= "model_error";
        error ??= HarnessBase.CUT_OFF_REPLY;
      }

      const limited = reason === "tool_call_budget" || reason === "time_budget";

      if (value === undefined && limited && session.reply !== undefined && budget.finalizeMs() > 0) {
        const closing = await session.reply(this.closingRequest(), until(limits.finalizeDeadline), listen);
        const halted = halt();

        if (halted !== undefined) throw halted.error;

        usage.add([closing.usage]);
        source = "reply_call";

        if (closing.ok) {
          value = closing.text;
        } else {
          if (closing.kind === "aborted" && cancelled()) reason = "cancelled";

          error = closing.error;
          log.warn("closing reply failed", { harness: this.spec.name, kind: closing.kind, error: closing.error });
        }
      }

      log.info("text answer", { harness: this.spec.name, source, ok: value !== undefined, partial: reason });

      return {
        held,
        run: {
          value,
          partialReason: reason,
          error,
          toolCalls: budget.toolCalls,
          steps,
          usage: usage.calls,
          totals: usage.totals,
          assignments: [],
          compactions,
        },
      };
    }

    if (reason === "cancelled") {
      return {
        held,
        run: {
          value: undefined,
          partialReason: reason,
          error,
          toolCalls: budget.toolCalls,
          steps,
          usage: usage.calls,
          totals: usage.totals,
          assignments: outcomes,
          compactions,
        },
      };
    }

    let finalizedCompacted = false;

    if (live !== undefined && compactDue && budget.finalizeMs() > 0) {
      const held = gauge.held;
      const made = await compactor.checkpoint(live, until(limits.finalizeDeadline), false);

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
    let closed = await this.finalAnswer(session, reason, until(limits.finalizeDeadline), log);

    if (
      !closed.outcome.ok &&
      closed.outcome.kind === "context_overflow" &&
      live !== undefined &&
      !finalizedCompacted &&
      budget.finalizeMs() > 0
    ) {
      const held = gauge.held;
      const made = await compactor.checkpoint(live, until(limits.finalizeDeadline), true);

      usage.add(made.usage);

      if (made.ok) {
        if (closed.source === "final_call") {
          usage.add(closed.outcome.usage.filter((call) => call.inputTokens !== undefined));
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

        closed = await this.finalAnswer(session, reason, until(limits.finalizeDeadline), log);
      } else {
        log.warn("compaction failed", { harness: this.spec.name, kind: made.kind, error: made.error });
      }
    }

    const final = closed.outcome;
    const finalTotals = new UsageTally(final.usage).totals;

    if (closed.source === "final_call") usage.add(final.usage);

    log.info("final answer", {
      harness: this.spec.name,
      source: closed.source,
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
        held,
        run: {
          value: undefined,
          partialReason: reason ?? (final.kind === "aborted" ? cutBy() : "model_error"),
          error: final.error,
          ...counts,
        },
      };
    }

    return { held, run: { value: final.value, partialReason: reason, error, ...counts } };
  }
}
