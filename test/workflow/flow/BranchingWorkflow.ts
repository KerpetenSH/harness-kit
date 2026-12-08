import { FlowWorkflowBase, Workflow } from "../../../src/index.ts";
import { branchingFlow } from "./flow-utils.ts";

@Workflow({
  name: "branching-order",
  description: "Prices an order with branching, conditions, and fragments.",
  flow: branchingFlow(),
})
export class BranchingWorkflow extends FlowWorkflowBase<ReturnType<typeof branchingFlow>> {}
