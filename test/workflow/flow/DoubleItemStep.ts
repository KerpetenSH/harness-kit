import { Service } from "@asenajs/ioc";
import { Use } from "../../../src/index.ts";
import type { ItemInput } from "../types/flow.ts";
import { FlowCounter } from "./FlowCounter.ts";

@Service()
export class DoubleItemStep {
  @Use(FlowCounter)
  private readonly counter!: FlowCounter;

  public async execute(state: ItemInput) {
    this.counter.bump();
    await Promise.resolve();

    return { value: state.item * 2 + state.index * 0 };
  }
}
