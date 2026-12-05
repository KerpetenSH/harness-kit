import type { BudgetLimits, PartialReason } from "./types/budget.ts";

export class Budget {
  public readonly limits: BudgetLimits;
  private readonly now: () => number;
  private usedToolCalls = 0;
  private renewedAt = 0;

  public constructor(limits: BudgetLimits, now: () => number) {
    for (const [name, value] of Object.entries(limits)) {
      if (value === undefined) continue;

      if (!Number.isFinite(value) || value < 0) throw new Error(`budget ${name} must be a finite number >= 0`);
    }

    if (limits.finalizeDeadline < limits.stepDeadline)
      throw new Error("the finalize deadline is before the step deadline");

    this.limits = limits;
    this.now = now;
  }

  public get toolCalls(): number {
    return this.usedToolCalls;
  }

  public stepMs(): number {
    return Math.max(0, this.limits.stepDeadline - this.now());
  }

  public finalizeMs(): number {
    return Math.max(0, this.limits.finalizeDeadline - this.now());
  }

  public beforeStep(): PartialReason | undefined {
    if (this.stepMs() <= 0) return "time_budget";

    return undefined;
  }

  /** Gives the tool call budget anew: `maxToolCalls` holds for the calls from now on, and `toolCalls` goes on counting. */
  public renew(): void {
    this.renewedAt = this.usedToolCalls;
  }

  public takeToolCall(): PartialReason | undefined {
    const { maxToolCalls } = this.limits;

    if (this.stepMs() <= 0) return "time_budget";
    if (maxToolCalls !== undefined && this.usedToolCalls - this.renewedAt >= maxToolCalls) return "tool_call_budget";

    this.usedToolCalls++;

    return undefined;
  }
}
