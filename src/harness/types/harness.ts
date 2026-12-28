import type { z } from "zod";
import type { BudgetLimits, PartialReason, UsageTotals } from "../../budget/types/budget.ts";
import type {
  CallUsage,
  FinalizeOutcome,
  LlmAdapter,
  LlmSession,
  LlmToolCall,
  LlmToolResult,
  ResumableSession,
  SessionFailureKind,
  SessionRecord,
} from "../../llm/types/llm.ts";
import type { Run } from "../../run/Run.ts";
import type { BoundTool, ToolClass, ToolInterceptor } from "../../tool/types/tool.ts";
import type { ContextGauge } from "../ContextGauge.ts";
import type { SessionCompactor } from "../SessionCompactor.ts";

export type HarnessLogFields = Readonly<Record<string, string | number | boolean | undefined>>;

export interface HarnessLogger {
  debug(message: string, fields?: HarnessLogFields): void;
  info(message: string, fields?: HarnessLogFields): void;
  warn(message: string, fields?: HarnessLogFields): void;
}

export type HarnessClass = abstract new (...args: never[]) => object;

export interface HarnessDeclaration<Output = unknown> {
  readonly name?: string;
  readonly tools: readonly ToolClass[];
  /**
   * Optional explicit permission lock: when given, every permission used by the harness's tools must be listed and
   * unused entries are refused. When omitted, permissions are derived from the tools' `@Use` capabilities.
   */
  readonly permissions?: readonly string[];
  readonly output?: z.ZodType<Output>;
  readonly finalizeRequest?: string;
  /**
   * `true` hides a tool from the model when the run's permission group misses a permission of one of its required
   * uses, and the run starts without it. Left out, such a run does not start.
   */
  readonly toolsByGrant?: boolean;
}

/**
 * A harness declaration whose `tools` is a function, for tools only known when the program starts. The kit calls it
 * once, when the tools are first read: at `HarnessApplication.create` at the latest. A tool name is unique in a program.
 */
export interface StartupHarnessDeclaration<Output = unknown> extends Omit<HarnessDeclaration<Output>, "tools"> {
  readonly tools: () => readonly ToolClass[];
}

export interface HarnessSpec {
  readonly name: string;
  readonly tools: readonly ToolClass[];
  /** Explicit permission list when declared; `undefined` when derived from tools. */
  readonly permissions?: readonly string[];
  readonly output?: z.ZodType;
  readonly finalizeRequest?: string;
  readonly toolsByGrant?: boolean;
}

export interface HarnessOptions {
  readonly llm: LlmAdapter;
  /** The run the tools run in; left out, the run that is open. */
  readonly run?: Run;
  readonly limits: BudgetLimits;
  readonly now: () => number;
  readonly log: HarnessLogger;
  /**
   * The work of the run, one message after the other. The first is sent with the context, and each later one when the
   * one before it has ended. Only a run with a notebook takes them (`runWithNotes`).
   */
  readonly assignments?: readonly Assignment[];
  /**
   * The size of the model's context window in tokens. With it the harness compacts the session before a request that
   * would not leave the reserve of the window free (`ContextGauge`): the model writes a summary of its work so far,
   * and the session goes on with its stable start, a checkpoint that holds the summary, and the open assignment. Left
   * out, the session is compacted only after the provider refused a request as too long.
   */
  readonly contextWindow?: number;
  /**
   * What the model is asked to keep when the session is compacted. Left out, the kit's own headings are used
   * (`SessionCompactor.DEFAULT`).
   */
  readonly compaction?: Compaction;
  /**
   * Cancels the run when it aborts: the model call under way is aborted, a tool call is no longer waited for, and
   * the run returns with the reason `cancelled`, without a final answer.
   */
  readonly signal?: AbortSignal;
  /** Tells the caller what the run does while it does it; a list tells every listener, in its order. */
  readonly events?: HarnessEvents | readonly HarnessEvents[];
  /**
   * Stand around every tool call of the run but a notebook's, in order: `before` refuses a call or changes its input,
   * `after` changes what the model is sent. Their time counts against the deadlines unless they wait in `offTheClock`.
   */
  readonly interceptors?: readonly ToolInterceptor[];
  /**
   * Tools for this run only, or for a whole conversation, offered after the harness's own in this order. Their names
   * and capabilities are checked when the run starts. `HarnessRegistry` and the flow plan show the own tools only.
   */
  readonly tools?: readonly ToolClass[];
}

/**
 * What a harness run tells its caller while it runs. A listener that throws ends the run with its error; one marked
 * `isolate` is named in a warning of the run's log instead and gets no further event. A rejected promise is a throw.
 */
export interface HarnessEvents {
  /** The name of the listener in that warning; left out, its place in the list. */
  readonly name?: string;
  readonly isolate?: boolean;
  /** A piece of the text the model is writing, as it arrives; a model client that does not stream never sends one. */
  onText?(delta: string): void;
  /** A tool call the model made, right before the tool runs or the call is refused. */
  onToolStart?(call: LlmToolCall): void;
  /** What the model is sent for a tool call: the tool's output, or the error that took its place. */
  onToolEnd?(call: LlmToolCall, result: LlmToolResult): void;
  /** A model step that ended, with its token counts. */
  onStep?(usage: CallUsage): void;
  /**
   * The assignment at `index` of the run's `assignments` opens, before the first model step on it; the one before it
   * has ended. Every step and tool call until the next one opens belongs to it.
   */
  onAssignment?(assignment: Assignment, index: number): void;
}

/** The options of a harness run that belong to one turn of a conversation. */
export type TurnKey = "limits" | "run" | "signal" | "events" | "assignments";

/** What a conversation is opened with: a run's options without those of one turn, and a transcript to go on from. */
export type ConversationOptions<Options extends HarnessOptions = HarnessOptions> = Omit<Options, TurnKey> & {
  readonly transcript?: ConversationTranscript;
};

/** What one message of a conversation is answered with. `run` left out is the run open when the message is sent. */
export interface TurnOptions {
  readonly limits: BudgetLimits;
  readonly run?: Run;
  readonly signal?: AbortSignal;
  readonly events?: HarnessEvents | readonly HarnessEvents[];
}

/** A conversation as JSON, to save and to open a later conversation with. */
export interface ConversationTranscript {
  readonly harness: string;
  readonly turns: number;
  readonly session: SessionRecord;
}

/** The session a conversation keeps between its turns, with what measures and compacts it. */
export interface HeldSession {
  readonly session: LlmSession;
  readonly live: ResumableSession | undefined;
  readonly gauge: ContextGauge;
  readonly compactor: SessionCompactor<never>;
  compactDue: boolean;
  offered: readonly string[];
}

export interface OpenTurn {
  readonly message: string;
  readonly held: HeldSession | undefined;
  readonly record: SessionRecord | undefined;
}

/** The tools given to one run: those it offers, made for it, and the names of those its grant hides. */
export interface AddedTools {
  readonly offered: readonly BoundTool[];
  readonly hidden: readonly string[];
}

export interface DrivenRun {
  readonly run: HarnessRun<unknown>;
  readonly held: HeldSession;
}

export interface TurnOutcome {
  readonly run: HarnessRun<string>;
  readonly held: HeldSession | undefined;
}

/** Answers one message of a conversation; the harness gives it to the `Conversation` it opens. */
export type TurnRunner = (turn: OpenTurn, options: TurnOptions) => Promise<TurnOutcome>;

/**
 * What a harness wants kept when its session is compacted. `instructions` tell the model what to write, as the
 * headings of the summary with a line under each that says what belongs there. `headings` are those heading lines:
 * a summary that holds none of them is asked for once more, and then counts as failed. `facts` is text the harness
 * writes itself each time the session is compacted, such as the files a run has read: it goes into the checkpoint
 * before the model's summary, so the model need not repeat it. Left out, a run with a notebook puts the list of its
 * notes there.
 */
export interface Compaction {
  readonly instructions: string;
  readonly headings: readonly string[];
  readonly facts?: () => string | undefined;
}

/**
 * One piece of work the harness gives the model in a run with a notebook. `text` is the user message. `background`
 * is a longer text that several assignments in a row can share: it is sent before the first of them, not again while
 * the next ones name the same text, and it is kept beside the open assignment when the session is compacted. An
 * assignment ends when the model replies without a tool call, when its tool call budget is used up, or, with a
 * `key`, as soon as the notebook holds a note under that key. Such a key is that assignment's alone: while another
 * assignment is open, a call that writes or removes a note under it is refused with an error the model reads, which
 * names the key of the open assignment. Every log line the run writes while the assignment is
 * open carries the fields of `log`, so a reader of the log can tell which piece of work a tool call belongs to.
 *
 * A `background` is stable: the session keeps a prompt cache mark at its end. A `fresh` assignment starts from the
 * start of the session: before it is sent, every message after the context is dropped without a summary, so the
 * model sees the context, the background and the assignment, and nothing of the work before. The notebook stays.
 * Use it for pieces of work that must not lean on each other, such as findings that each get their own verdict:
 * every one reads the context and a shared background from the prompt cache.
 */
export interface Assignment {
  readonly text: string;
  readonly background?: string;
  readonly key?: string;
  readonly log?: HarnessLogFields;
  readonly fresh?: boolean;
}

/** What became of one assignment the model was given. */
export interface AssignmentRun {
  /** Why the work on the assignment was cut short; `undefined` when the model ended it itself. */
  readonly partialReason: PartialReason | undefined;
  /** The keys of the notes the notebook holds that were last written while this assignment was open. */
  readonly keys: readonly string[];
  /** The tool calls that were counted while this assignment was open; the calls of the notebook's tools are not. */
  readonly toolCalls: number;
  /** The model steps that were taken while this assignment was open. */
  readonly steps: number;
}

/**
 * What a `Notebook` is built with. `entry` is the schema of one note, and `holds` says in a few words what one note
 * is; it completes the sentence "A note is ..." in the description of `write_note`. `capacity` is the largest number
 * of notes; left out, the notebook takes any number. `label` gives the short line `list_notes` shows beside a key.
 */
export interface NotebookOptions<Note> {
  readonly entry: z.ZodType<Note>;
  readonly holds: string;
  readonly capacity?: number;
  readonly label?: (note: Note) => string;
}

export interface HarnessRun<T> {
  readonly value: T | undefined;
  readonly partialReason: PartialReason | undefined;
  readonly error: string | undefined;
  readonly toolCalls: number;
  readonly steps: number;
  readonly usage: readonly CallUsage[];
  readonly totals: UsageTotals;
  /** One entry for each assignment the model was given, in their order; empty for a run without assignments. */
  readonly assignments: readonly AssignmentRun[];
  /** How many times the session was compacted. */
  readonly compactions: number;
}

/**
 * Where a harness run's answer came from: `closing_step` is the text the model ended the tool phase with, taken when
 * it fits the output schema; `final_call` is the separate final call that asks for the answer.
 */
export type AnswerSource = "closing_step" | "final_call";

export interface FinalAnswer<T> {
  readonly source: AnswerSource;
  readonly outcome: FinalizeOutcome<T>;
}

/**
 * What a compaction made. `checkpoint` is the message that takes the place of the part of the session that is taken
 * out, and `shrink` the share the summary request was shortened to, when the provider refused it whole. `usage` holds
 * every summary call, a refused one included.
 */
export type CheckpointOutcome =
  | {
      readonly ok: true;
      readonly checkpoint: string;
      readonly shrink: number | undefined;
      readonly usage: readonly CallUsage[];
    }
  | {
      readonly ok: false;
      readonly kind: SessionFailureKind;
      readonly error: string;
      readonly usage: readonly CallUsage[];
    };

export type MadeCheckpoint = Extract<CheckpointOutcome, { ok: true }>;
