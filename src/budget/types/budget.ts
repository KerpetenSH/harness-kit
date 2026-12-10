/** Why a harness run was cut short. `cancelled` is a run its caller's `signal` ended; it has no final answer. */
export type PartialReason = "tool_call_budget" | "time_budget" | "model_error" | "cancelled";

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

export interface DeadlineTimer {
  left: number;
  armedAt: number;
  readonly controller: AbortController;
  handle: ReturnType<typeof setTimeout> | undefined;
}
