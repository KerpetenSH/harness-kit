import type { z } from "zod";
import { Harness, HarnessBase } from "../../src/index.ts";
import { testOutput } from "../schemas/fake-schema.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";

@Harness({ name: "test", tools: [FakeReadFileTool], permissions: [] })
export class TestHarness extends HarnessBase<string, z.infer<typeof testOutput>> {
  protected override readonly output = testOutput;
  protected override readonly finalizeRequest = "report now";

  protected instructions(): string {
    return "find bugs";
  }

  protected context(): string {
    return "diff";
  }
}
