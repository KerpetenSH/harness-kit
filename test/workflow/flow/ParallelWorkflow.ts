import { FlowWorkflowBase, Workflow } from "../../../src/index.ts";
import { parallelFlow } from "./flow-utils.ts";

@Workflow({
  name: "parallel-demo",
  description: "Runs concurrent parallel and parallelScoped branches inside a run.",
  flow: parallelFlow(),
})
export class ParallelWorkflow extends FlowWorkflowBase<ReturnType<typeof parallelFlow>> {}
