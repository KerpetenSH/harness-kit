import { HarnessApplication } from "@kerpetensh/harness-kit";
import { ReadFileTool } from "./ReadFileTool";
import { SummaryHarness } from "./SummaryHarness";
import { SummaryStep } from "./SummaryStep";
import { SummaryWorkflow } from "./SummaryWorkflow";
import { TextFile } from "./TextFile";
import type { SummaryInput } from "./types/summary";

export async function summarize(input: SummaryInput): Promise<string> {
  const app = await HarnessApplication.create({
    components: [TextFile, ReadFileTool, SummaryHarness, SummaryStep, SummaryWorkflow],
  });

  await app.start();

  try {
    const workflow = await app.resolve(SummaryWorkflow);

    return await workflow.run(input);
  } finally {
    await app.stop();
  }
}
