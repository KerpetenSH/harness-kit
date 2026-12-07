import { FlowWorkflowBase, Workflow } from "../../../src/index.ts";
import { brokenTryFlow } from "./flow-utils.ts";

@Workflow({
  name: "broken-try",
  description: "Attempts to catch a step failure when run component building fails.",
  flow: brokenTryFlow(),
})
export class BrokenTryWorkflow extends FlowWorkflowBase<ReturnType<typeof brokenTryFlow>> {}
