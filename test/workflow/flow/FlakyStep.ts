import { Service } from "@asenajs/ioc";
import { Use } from "../../../src/index.ts";
import type { TryRetryInput } from "../types/flow.ts";
import { FlowCounter } from "./FlowCounter.ts";

@Service()
export class FlakyStep {
  @Use(FlowCounter)
  private readonly counter!: FlowCounter;

  public execute(state: TryRetryInput) {
    const attempt = this.counter.bump();

    if (state.fatal === true) throw new RangeError("fatal-range");

    if (attempt <= state.failTimes) throw new Error(`transient-${attempt}`);

    return { okValue: `ok-${attempt}` };
  }
}
