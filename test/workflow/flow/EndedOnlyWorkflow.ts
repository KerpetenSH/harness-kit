import { FlowWorkflowBase, Workflow } from "../../../src/index.ts";
import { endedOnlyFlow } from "./flow-utils.ts";

@Workflow({
  name: "ended-only",
  description: "Ends cleanly along every mutually exclusive branch without finish.",
  flow: endedOnlyFlow(),
})
export class EndedOnlyWorkflow extends FlowWorkflowBase<ReturnType<typeof endedOnlyFlow>> {}
