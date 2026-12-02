import type { z } from "zod";
import type { BudgetLimits, PartialReason, UsageTotals } from "../../budget/types/budget.ts";
import type { CallUsage, FinalizeOutcome, LlmAdapter } from "../../llm/types/llm.ts";
import type { Run } from "../../run/Run.ts";
import type { ToolClass } from "../../tool/types/tool.ts";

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

/** The input of `write_note`: the key and the note to keep under it. */
export interface NoteInput<Note> {
  readonly key: string;
  readonly value: Note;
}

/** How a harness run with a notebook ended and what it used. Its answer is in the notebook. */
export interface NotebookRun {
  readonly partialReason: PartialReason | undefined;
  readonly error: string | undefined;
  readonly toolCalls: number;
  readonly steps: number;
  readonly usage: readonly CallUsage[];
  readonly totals: UsageTotals;
}

export interface HarnessRun<T> extends NotebookRun {
  readonly value: T | undefined;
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
