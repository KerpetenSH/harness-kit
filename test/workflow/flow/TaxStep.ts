import { FlowStep, FlowStepBase } from "../../../src/index.ts";
import type { TaxInput } from "../types/flow.ts";

@FlowStep({ name: "tax", description: "Computes ten percent tax from a subtotal." })
export class TaxStep extends FlowStepBase {
  public execute(state: TaxInput) {
    return { tax: Math.round(state.subtotal * 0.1) };
  }
}
