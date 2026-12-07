import { FlowWorkflowBase, Workflow } from "../../../src/index.ts";
import { tryRetryFlow } from "./flow-utils.ts";

@Workflow({
  name: "try-retry",
  description: "Retries transient step failures and recovers via typed try/catch.",
  flow: tryRetryFlow(),
})
export class TryRetryWorkflow extends FlowWorkflowBase<ReturnType<typeof tryRetryFlow>> {}
