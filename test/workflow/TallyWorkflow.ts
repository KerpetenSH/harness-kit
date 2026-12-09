import { type After, Workflow, WorkflowBase } from "../../src/index.ts";
import { TallyStep } from "./TallyStep.ts";
import type { OrderInput } from "./types/workflow.ts";

@Workflow({ name: "tally", description: "Counts the items of an order.", steps: [TallyStep] })
export class TallyWorkflow extends WorkflowBase<OrderInput, After<typeof TallyStep>, number> {
  protected override finish(state: After<typeof TallyStep>): number {
    return state.count;
  }
}
