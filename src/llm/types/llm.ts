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

export interface ToolPhaseHooks {
  readonly runTool: (call: LlmToolCall) => Promise<LlmToolResult>;
  readonly onRefusedCall: (call: LlmToolCall, error: string) => void;
  readonly onCutOffCall: (call: LlmToolCall) => void;
  readonly shouldStop: () => boolean;
  readonly onUsage: (usage: CallUsage) => void;
}

/**
 * How the tool phase ended. `cutOff` says that the model's last step ran into its output limit before it called a tool
 * or finished its reply, so the phase ended although the model did not end it.
 */
export type ToolPhaseOutcome =
  | { readonly ok: true; readonly steps: number; readonly cutOff?: boolean }
  | {
      readonly ok: false;
      readonly kind: Exclude<LlmFailureKind, "invalid_output">;
      readonly error: string;
      readonly steps: number;
    };

export type FinalizeOutcome<T> =
  | { readonly ok: true; readonly value: T; readonly usage: readonly CallUsage[] }
  | {
      readonly ok: false;
      readonly kind: LlmFailureKind;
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
}

export interface LlmAdapter {
  readonly provider: string;
  readonly model: string;
  start(input: SessionInput): LlmSession;
}
