import type { HarnessLogger, LlmAdapter } from "@kerpetensh/harness-kit";
import type { z } from "zod";
import type { readFileInput, summaryOutput } from "../schemas/summary-schema";

export type ReadFileInput = z.infer<typeof readFileInput>;

export type Summary = z.infer<typeof summaryOutput>;

export interface SummaryInput {
  readonly path: string;
  readonly llm: LlmAdapter;
  readonly log: HarnessLogger;
}
