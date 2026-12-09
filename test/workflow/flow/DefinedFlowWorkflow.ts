import { flow, Workflow, WorkflowBase } from "../../../src/index.ts";
import type { BaseFlowInput } from "../types/flow.ts";

@Workflow({ description: "Defines its flow inline via define()." })
export class DefinedFlowWorkflow extends WorkflowBase<BaseFlowInput, BaseFlowInput, string> {
  protected override define() {
    return flow<BaseFlowInput, string>()
      .step("double", (state) => ({ doubled: state.amount * 2 }))
      .finish((state) => `${state.kind}:${state.doubled}`);
  }
}
