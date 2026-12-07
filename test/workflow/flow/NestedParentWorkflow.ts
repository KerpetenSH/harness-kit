import { FlowWorkflowBase, Workflow } from "../../../src/index.ts";
import { nestedParentFlow } from "./flow-utils.ts";

@Workflow({
  name: "nested-parent",
  description: "Composes ChildFlowWorkflow directly and scoped under an alias.",
  flow: nestedParentFlow(),
})
export class NestedParentWorkflow extends FlowWorkflowBase<ReturnType<typeof nestedParentFlow>> {}
