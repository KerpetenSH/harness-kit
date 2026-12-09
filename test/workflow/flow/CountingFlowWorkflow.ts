import { flow, Use, Workflow, WorkflowBase } from "../../../src/index.ts";
import type { BaseFlowInput } from "../types/flow.ts";
import { FlowCounter } from "./FlowCounter.ts";

@Workflow({ description: "Reads its own @Use field in an inline step." })
export class CountingFlowWorkflow extends WorkflowBase<BaseFlowInput, BaseFlowInput, string> {
  @Use(FlowCounter)
  private readonly counter!: FlowCounter;

  protected override define() {
    return flow<BaseFlowInput, string>()
      .step("count", () => ({ calls: this.counter.bump() }))
      .finish((state) => `${state.kind}:${state.calls}`);
  }
}
