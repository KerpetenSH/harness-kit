import { Harness, HarnessBase } from "@kerpetensh/harness-kit";
import { ReadFileTool } from "./ReadFileTool";
import { summaryOutput } from "./schemas/summary-schema";
import type { Summary } from "./types/summary";

@Harness({
  tools: [ReadFileTool],
  output: summaryOutput,
  finalizeRequest: "Give the summary now.",
})
export class SummaryHarness extends HarnessBase<string, Summary> {
  protected instructions(): string {
    return "Read the file with read_file, then summarize it in one sentence.";
  }

  protected context(path: string): string {
    return `The file is ${path}.`;
  }
}
