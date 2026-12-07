import { FlowStep, FlowStepBase } from "../../../src/index.ts";
import type { PriceInput } from "../types/flow.ts";

@FlowStep({ name: "quote", description: "Computes an initial quote from the amount." })
export class QuoteStep extends FlowStepBase {
  public execute(state: PriceInput) {
    return { quoted: state.amount * 2 };
  }
}
