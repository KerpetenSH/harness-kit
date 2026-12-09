import { Service } from "@asenajs/ioc";
import { Use } from "../../../src/index.ts";
import type { ParallelInput } from "../types/flow.ts";
import { FlowCounter } from "./FlowCounter.ts";
import { FlowHookTracker } from "./FlowHookTracker.ts";

@Service()
export class ParallelLeftStep {
  @Use(FlowCounter)
  private readonly counter!: FlowCounter;

  @Use(FlowHookTracker)
  private readonly tracker!: FlowHookTracker;

  public async execute(state: ParallelInput) {
    this.counter.bump();
    await Promise.resolve();

    return { left: state.seed + 1, hooks: this.tracker.started.length };
  }
}
