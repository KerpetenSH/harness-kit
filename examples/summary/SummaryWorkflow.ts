import { type After, Workflow, WorkflowBase } from "@kerpetensh/harness-kit";
import { SummaryStep } from "./SummaryStep";
import type { SummaryInput } from "./types/summary";

@Workflow({ name: "summary", description: "Summarizes a text file.", steps: [SummaryStep] })
export class SummaryWorkflow extends WorkflowBase<SummaryInput, After<typeof SummaryStep>, string> {
  protected finish(state: After<typeof SummaryStep>): string {
    return state.summary;
  }
}
