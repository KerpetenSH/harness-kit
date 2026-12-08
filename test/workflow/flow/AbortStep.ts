import { FlowStep, FlowStepBase } from "../../../src/index.ts";
import type { BaseFlowInput } from "../types/flow.ts";

@FlowStep({ name: "abort", description: "Always ends the workflow immediately with an aborted summary." })
export class AbortStep extends FlowStepBase {
  public execute(_state: BaseFlowInput) {
    return this.end({ summary: "aborted" });
  }
}
