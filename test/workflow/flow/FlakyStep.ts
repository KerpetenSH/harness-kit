import { FlowStep, FlowStepBase, Use } from "../../../src/index.ts";
import type { TryRetryInput } from "../types/flow.ts";
import { FlowCounter } from "./FlowCounter.ts";

@FlowStep({ name: "flaky", description: "Fails a configured number of times before succeeding." })
export class FlakyStep extends FlowStepBase {
  @Use(FlowCounter)
  private readonly counter!: FlowCounter;

  public execute(state: TryRetryInput) {
    const attempt = this.counter.bump();

    if (state.fatal === true) throw new RangeError("fatal-range");

    if (attempt <= state.failTimes) throw new Error(`transient-${attempt}`);

    return { okValue: `ok-${attempt}` };
  }
}
