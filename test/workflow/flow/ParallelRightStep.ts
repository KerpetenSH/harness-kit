import { FlowStep, FlowStepBase, Use } from "../../../src/index.ts";
import type { ParallelInput } from "../types/flow.ts";
import { FlowCounter } from "./FlowCounter.ts";

@FlowStep({ name: "parallel-right", description: "Produces the right parallel branch output." })
export class ParallelRightStep extends FlowStepBase {
  @Use(FlowCounter)
  private readonly counter!: FlowCounter;

  public async execute(state: ParallelInput) {
    this.counter.bump();
    await Promise.resolve();

    return { right: state.seed * 10 };
  }
}
