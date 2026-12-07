import { FlowWorkflowBase, Workflow } from "../../../src/index.ts";
import type { RescueInput } from "../types/flow.ts";
import { rescueFlow } from "./flow-utils.ts";

@Workflow({
  name: "rescue-flow",
  description: "Captures partial accumulated state in rescue when a branch explodes.",
  flow: rescueFlow(),
})
export class RescueWorkflow extends FlowWorkflowBase<ReturnType<typeof rescueFlow>> {
  protected override rescue(
    error: unknown,
    state: RescueInput & Partial<{ readonly amount: number; readonly quoted: number }>,
  ): string {
    const message = error instanceof Error ? error.message : String(error);

    return `rescued:${message}:quoted=${state.quoted}`;
  }
}
