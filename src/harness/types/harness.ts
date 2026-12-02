import type { z } from "zod";
import type { BudgetLimits, PartialReason, UsageTotals } from "../../budget/types/budget.ts";
import type { CallUsage, FinalizeOutcome, LlmAdapter } from "../../llm/types/llm.ts";
import type { Run } from "../../run/Run.ts";
import type { ToolClass, ToolDeclaration } from "../../tool/types/tool.ts";

export type HarnessLogFields = Readonly<Record<string, string | number | boolean | undefined>>;

export interface HarnessLogger {
  debug(message: string, fields?: HarnessLogFields): void;
  info(message: string, fields?: HarnessLogFields): void;
  warn(message: string, fields?: HarnessLogFields): void;
}

export type HarnessClass = abstract new (...args: never[]) => object;

export interface HarnessSpec {
  readonly name: string;
  readonly tools: readonly ToolClass[];
  /** Every permission the harness's tools can use, optional uses included. */
  readonly permissions: readonly string[];
}

export interface HarnessOptions {
  readonly llm: LlmAdapter;
  /** The run the tools run in; left out, the run that is open. */
  readonly run?: Run;
  readonly limits: BudgetLimits;
  readonly now: () => number;
  readonly log: HarnessLogger;
}

export interface HarnessRun<T> {
  readonly value: T | undefined;
  readonly partialReason: PartialReason | undefined;
  readonly error: string | undefined;
  readonly toolCalls: number;
  readonly steps: number;
  readonly usage: readonly CallUsage[];
  readonly totals: UsageTotals;
}

/**
 * Where a harness run's answer came from: `closing_step` is the text the model ended the tool phase with, taken when
 * it fits the output schema; `final_call` is the separate final call that asks for the answer; `answer_tools` is the
 * harness's `AnswerBook`, which the model wrote through its tools during the tool phase.
 */
export type AnswerSource = "closing_step" | "final_call" | "answer_tools";

/**
 * A tool of an `AnswerBook`: the model calls it like any other tool, and `run` gets the input after `input` has parsed
 * it. The text `run` returns goes back to the model as the call's result; a `ToolError` it throws goes back as the
 * call's error.
 */
export interface AnswerTool<S extends z.ZodType = z.ZodType> extends ToolDeclaration<S> {
  run(input: z.infer<S>): string;
}

export interface FinalAnswer<T> {
  readonly source: AnswerSource;
  readonly outcome: FinalizeOutcome<T>;
}
