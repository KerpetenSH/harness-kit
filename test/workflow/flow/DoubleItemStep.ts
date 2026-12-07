import { FlowStep, FlowStepBase, Use } from "../../../src/index.ts";
import type { ItemInput } from "../types/flow.ts";
import { FlowCounter } from "./FlowCounter.ts";

@FlowStep({ name: "double-item", description: "Doubles a single item concurrently inside forEach." })
export class DoubleItemStep extends FlowStepBase {
  @Use(FlowCounter)
  private readonly counter!: FlowCounter;

  public async execute(state: ItemInput) {
    this.counter.bump();
    await Promise.resolve();

    return { value: state.item * 2 + state.index * 0 };
  }
}
