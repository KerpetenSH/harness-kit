import type { z } from "zod";
import { Harness, HarnessBase } from "../../src/index.ts";
import { testOutput } from "../schemas/fake-schema.ts";
import { InferredTool } from "../tool/InferredTool.ts";

@Harness({
  tools: [InferredTool],
  output: testOutput,
  finalizeRequest: "Finish now.",
})
export class InferredHarness extends HarnessBase<string, z.infer<typeof testOutput>> {
  protected instructions(): string {
    return "run inferred_tool";
  }

  protected context(request: string): string {
    return request;
  }
}
