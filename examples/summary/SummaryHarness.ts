import { Harness, HarnessBase } from "@kerpetensh/harness-kit";
import { ReadFileTool } from "./ReadFileTool";
import { summaryOutput } from "./schemas/summary-schema";
import type { Summary } from "./types/summary";

@Harness({ name: "summary", tools: [ReadFileTool], permissions: ["files:read"] })
export class SummaryHarness extends HarnessBase<string, Summary> {
  protected override readonly output = summaryOutput;
  protected override readonly finalizeRequest = "Give the summary now.";

  protected instructions(): string {
    return "Read the file with read_file, then summarize it in one sentence.";
  }

  protected context(path: string): string {
    return `The file is ${path}.`;
  }
}
