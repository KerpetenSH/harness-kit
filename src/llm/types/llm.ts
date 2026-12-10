import type { z } from "zod";
import type { ToolSpec } from "../../tool/types/tool.ts";

export interface LlmToolCall {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
}

export interface LlmToolResult {
  readonly id: string;
  readonly name: string;
  readonly output: unknown;
  readonly isError: boolean;
}

export interface CallUsage {
  readonly inputTokens: number | undefined;
  readonly outputTokens: number | undefined;
  readonly cacheReadTokens: number | undefined;
  readonly cacheWriteTokens: number | undefined;
}

export type LlmFailureKind = "model_error" | "aborted" | "invalid_output";

/**
 * Why a tool phase or a summary call gave nothing. `context_overflow` is a `model_error` of one cause: the provider
 * refused the request as too long for the model's context window, so a shorter request can still be answered.
 */
export type SessionFailureKind = Exclude<LlmFailureKind, "invalid_output"> | "context_overflow";

export interface ToolPhaseHooks {
  readonly runTool: (call: LlmToolCall) => Promise<LlmToolResult>;
  readonly onRefusedCall: (call: LlmToolCall, error: string) => void;
  readonly onCutOffCall: (call: LlmToolCall) => void;
  readonly shouldStop: () => boolean;
  readonly onUsage: (usage: CallUsage) => void;
  readonly onStepError?: (usage: CallUsage) => void;
  /** Gets the text the model writes, piece by piece as it arrives. A session that cannot stream never calls it. */
  readonly onText?: (delta: string) => void;
}

/**
 * How the tool phase ended. `cutOff`: the last step ran into the output limit before it called a tool or finished
 * its reply. `text`: what the model wrote in its last step, when that step called no tool.
 */
export type ToolPhaseOutcome =
  | { readonly ok: true; readonly steps: number; readonly cutOff?: boolean; readonly text?: string }
  | {
      readonly ok: false;
      readonly kind: SessionFailureKind;
      readonly error: string;
      readonly steps: number;
    };

export type FinalizeOutcome<T> =
  | { readonly ok: true; readonly value: T; readonly usage: readonly CallUsage[] }
  | {
      readonly ok: false;
      readonly kind: LlmFailureKind | "context_overflow";
      readonly error: string;
      readonly usage: readonly CallUsage[];
    };

/**
 * The answer written by the model step that ended the tool phase, checked against the final answer's schema as
 * `finalize` checks its answer. `usage` is the usage of that step, which the tool phase already reported through
 * `onUsage`; it is given again only to describe the answer, not to be counted a second time.
 */
export type ClosingAnswer<T> =
  | { readonly ok: true; readonly value: T; readonly usage: CallUsage }
  | { readonly ok: false; readonly error: string; readonly usage: CallUsage };

/** The text the model wrote when `summarize` asked it, or why the call gave none. */
export type SummaryOutcome =
  | { readonly ok: true; readonly summary: string; readonly usage: CallUsage; readonly cutOff?: boolean }
  | {
      readonly ok: false;
      readonly kind: SessionFailureKind;
      readonly error: string;
      readonly usage: CallUsage;
      readonly calledTool?: boolean;
      readonly cutOff?: boolean;
      readonly sentChars?: number;
    };

/** The text the model wrote when `reply` asked it, or why the call gave none. */
export type ReplyOutcome =
  | { readonly ok: true; readonly text: string; readonly usage: CallUsage }
  | { readonly ok: false; readonly kind: SessionFailureKind; readonly error: string; readonly usage: CallUsage };

/** What a session holds, as JSON. Only a session of the same `kind` reads `state` and goes on from it. */
export interface SessionRecord {
  readonly kind: string;
  readonly state: unknown;
}

/**
 * One user message of a session. A `stable` message stays the same for many requests, such as the diff a session
 * works on: the stable messages a session starts with, right after the context, are its stable start, and a session
 * keeps a prompt cache mark at the end of it, so that a restart reads it from the cache.
 */
export interface SessionMessage {
  readonly text: string;
  readonly stable?: boolean;
}

export interface SummaryOptions {
  /**
   * A share of the session's size, above 0 and below 1. With it the messages after the stable start are not sent as
   * they are: they go as one text message, a transcript that is shortened until the whole request is at most that
   * share of the session. The oldest steps lose detail first: their tool results are cut, then left out, and then the
   * steps themselves go; the newest step is never left out. For a request the provider refused as too long.
   */
  readonly shrink?: number;
  /** Whether to forbid tool calls (`toolChoice: "none"`). Leave unset to keep the active tool prefix cached. */
  readonly disableTools?: boolean;
}

export interface SessionInput {
  readonly instructions: string;
  readonly context: string;
  readonly tools: readonly ToolSpec[];
  /**
   * The schema of the final answer, the same one `finalize` gets later. A session whose provider keeps the output
   * format in its prompt cache key sends it on every call, from the first tool step, so that the final answer reads
   * the cached prefix of the tool steps, and the text the model ends the tool phase with can be taken as the answer
   * (`closingAnswer`). Without it the tool steps send no format.
   */
  readonly output?: z.ZodType<unknown>;
  /**
   * The record of an earlier session to go on from. The session starts with the record's messages, its context
   * included, and `context` is not sent. A record of another kind throws.
   */
  readonly record?: SessionRecord;
}

export interface LlmSession {
  runTools(hooks: ToolPhaseHooks, signal: AbortSignal): Promise<ToolPhaseOutcome>;
  finalize<T>(request: string, output: z.ZodType<T>, signal: AbortSignal): Promise<FinalizeOutcome<T>>;
  /**
   * The answer the model wrote in the step that ended the tool phase, when the session sent the final answer's format
   * on every tool step and the last `runTools` ended because the model answered with text instead of calling a tool.
   * `undefined` in every other case: no format on the tool steps, a tool phase that a stop condition, an error or an
   * abort ended, or a last step that called a tool or wrote no text. A valid answer replaces the final call; an
   * invalid one is reported with its error, and the caller then makes the final call. Required, so that a session
   * that wraps another cannot lose the closing answer by leaving the method out: a wrapper forwards it to the session
   * it wraps, and a session that never offers one returns `undefined`. `HarnessBase` refuses a session without it
   * before the first model call.
   */
  closingAnswer<T>(output: z.ZodType<T>): Promise<ClosingAnswer<T> | undefined>;
  /**
   * Adds a user message to the end of the session. The next `runTools` sends it. A `stable` message that follows only
   * the context and other stable messages becomes the end of the session's stable start. `send`, `summarize`,
   * `restart` and `recent` are what a run with assignments or a context window needs: `HarnessBase` gives the model
   * its next assignment with `send` and compacts the session with the other three. A session may leave the four out;
   * `HarnessBase` then refuses such a run before the first model call, so a session that wraps another forwards them.
   */
  send?(message: string, stable?: boolean): void;
  /**
   * Asks the model for a text that answers `request`, with everything the session holds and without a tool call. The
   * session itself stays as it was: neither the request nor the answer is added to it. A reply that ran into the
   * output limit is a failure, and a request the provider refused as too long fails with `context_overflow`.
   */
  summarize?(request: string, signal: AbortSignal, options?: SummaryOptions): Promise<SummaryOutcome>;
  /**
   * Drops every message after the context and puts `messages` in their place, each as a user message. The
   * instructions, the context and the tools stay. The stable messages `messages` begins with are the new stable
   * start.
   */
  restart?(messages: readonly SessionMessage[]): void;
  /**
   * The newest steps of the session as plain text, at most `maxChars` characters: as many whole steps as fit, counted
   * from the newest, and at least the newest one, with its tool results cut when it is longer. A step is a reply of
   * the model and the results of the tools it called. An empty text when the session holds no step.
   */
  recent?(maxChars: number): string;
  /**
   * Asks the model for a text that answers `request`, without a tool call, and adds the request and the reply to the
   * session. A reply without text is a failure and adds nothing.
   */
  reply?(request: string, signal: AbortSignal, onText?: (delta: string) => void): Promise<ReplyOutcome>;
  /** What the session holds now, to start a later session from (`SessionInput.record`). */
  record?(): SessionRecord;
  /** Replaces the tools the session offers the model, from its next request on. */
  retool?(tools: readonly ToolSpec[]): void;
}

export type ResumableSession = LlmSession & Required<Pick<LlmSession, "send" | "summarize" | "restart" | "recent">>;

export interface LlmAdapter {
  readonly provider: string;
  readonly model: string;
  start(input: SessionInput): LlmSession;
  contextWindow?(signal: AbortSignal): Promise<number | undefined>;
}
