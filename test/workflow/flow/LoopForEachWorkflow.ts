import { FlowWorkflowBase, Workflow } from "../../../src/index.ts";
import { loopForEachFlow } from "./flow-utils.ts";

@Workflow({
  name: "loop-foreach",
  description: "Accumulates in a loop and maps over items concurrently.",
  flow: loopForEachFlow(),
})
export class LoopForEachWorkflow extends FlowWorkflowBase<ReturnType<typeof loopForEachFlow>> {}
