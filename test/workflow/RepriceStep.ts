import { type After, FlowStep, FlowStepBase } from "../../src/index.ts";
import type { PriceStep } from "./PriceStep.ts";
import type { Repriced } from "./types/workflow.ts";

@FlowStep({ name: "reprice", description: "Lowers the prices of a large order, and only notes a small one." })
export class RepriceStep extends FlowStepBase {
  public execute(state: After<typeof PriceStep>): Repriced {
    if (state.prices.length > 2) return { prices: state.prices.map((price) => price - 1) };

    return { repriced: false };
  }
}
