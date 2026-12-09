import { Service } from "@asenajs/ioc";
import { Use } from "../../../src/index.ts";
import type { ParallelInput } from "../types/flow.ts";
import { FlowCounter } from "./FlowCounter.ts";

@Service()
export class ParallelRightStep {
  @Use(FlowCounter)
  private readonly counter!: FlowCounter;

  public async execute(state: ParallelInput) {
    this.counter.bump();
    await Promise.resolve();

    return { right: state.seed * 10 };
  }
}
