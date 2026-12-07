import { FlowStep, FlowStepBase } from "../../../src/index.ts";
import type { QuotedOutput } from "../types/flow.ts";

@FlowStep({ name: "explode", description: "Throws an error while inspecting prior state." })
export class ExplodeStep extends FlowStepBase {
  public execute(state: QuotedOutput) {
    if (state.quoted >= Number.NEGATIVE_INFINITY) throw new Error(`boom:${state.quoted}`);

    return {};
  }
}
