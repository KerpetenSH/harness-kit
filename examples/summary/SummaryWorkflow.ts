import { Inject } from "@asenajs/ioc";
import { flow, Workflow, WorkflowBase } from "@kerpetensh/harness-kit";
import { SummaryHarness } from "./SummaryHarness";
import type { SummaryInput } from "./types/summary";

@Workflow({ description: "Summarizes a text file." })
export class SummaryWorkflow extends WorkflowBase<SummaryInput, SummaryInput, string> {
  @Inject(SummaryHarness)
  private readonly harness!: SummaryHarness;

  protected override define() {
    return flow<SummaryInput, string>()
      .step("summarize", async (state) => {
        const deadline = Date.now() + 60_000;

        const run = await this.harness.run(state.path, {
          llm: state.llm,
          limits: { maxToolCalls: 5, stepDeadline: deadline, finalizeDeadline: deadline + 30_000 },
          now: Date.now,
          log: state.log,
        });

        if (run.value === undefined) throw new Error(`the model gave no summary: ${run.error ?? run.partialReason}`);

        return { summary: run.value.summary };
      })
      .finish((state) => state.summary);
  }
}
