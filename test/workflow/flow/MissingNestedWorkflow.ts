import { FlowWorkflowBase, Workflow } from "../../../src/index.ts";
import { missingNestedFlow } from "./flow-utils.ts";

@Workflow({
  name: "missing-nested",
  description: "References a step inside a conditional branch to verify startup wiring errors.",
  flow: missingNestedFlow(),
})
export class MissingNestedWorkflow extends FlowWorkflowBase<ReturnType<typeof missingNestedFlow>> {}
