import { Inject } from "@asenajs/ioc";
import { FlowStep, FlowStepBase } from "@kerpetensh/harness-kit";
import { SummaryHarness } from "./SummaryHarness";
import type { SummaryInput } from "./types/summary";

@FlowStep({ name: "summarize", description: "Has the model read the file and summarize it." })
export class SummaryStep extends FlowStepBase {
  @Inject(SummaryHarness)
  private readonly harness!: SummaryHarness;

  public async execute(state: SummaryInput) {
    const deadline = Date.now() + 60_000;

    const run = await this.harness.run(state.path, {
      llm: state.llm,
      limits: { maxToolCalls: 5, stepDeadline: deadline, finalizeDeadline: deadline + 30_000 },
      now: Date.now,
      log: state.log,
    });

    if (run.value === undefined) throw new Error(`the model gave no summary: ${run.error ?? run.partialReason}`);

    return { summary: run.value.summary };
  }
}
