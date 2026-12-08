import { FlowWorkflowBase, Workflow } from "../../../../src/index.ts";
import { childFlow } from "./child-utils.ts";

@Workflow({
  name: "child-flow",
  description: "Computes quote and tax as a composable child workflow.",
  flow: childFlow(),
})
export class ChildFlowWorkflow extends FlowWorkflowBase<ReturnType<typeof childFlow>> {}
