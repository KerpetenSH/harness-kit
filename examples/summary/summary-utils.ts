import { HarnessApplication } from "@kerpetensh/harness-kit";
import { SummaryWorkflow } from "./SummaryWorkflow";
import type { SummaryInput } from "./types/summary";

export async function summarize(input: SummaryInput): Promise<string> {
  const app = await HarnessApplication.create({
    entries: [SummaryWorkflow],
  });

  await app.start();

  try {
    const workflow = await app.resolve(SummaryWorkflow);

    return await workflow.run(input);
  } finally {
    await app.stop();
  }
}
