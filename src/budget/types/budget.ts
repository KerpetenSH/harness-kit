export type PartialReason = "tool_call_budget" | "time_budget" | "model_error";

export interface BudgetLimits {
  /**
   * The most tool calls of one run, or of each assignment of a run that has assignments; left out, there is no tool
   * call limit.
   */
  readonly maxToolCalls?: number;
  readonly stepDeadline: number;
  readonly finalizeDeadline: number;
}

export interface UsageTotals {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number | undefined;
  readonly cacheWriteTokens: number | undefined;
  readonly calls: number;
  readonly unknownCounts: number;
}
