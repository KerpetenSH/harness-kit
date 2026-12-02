import type { z } from "zod";
import { Harness, HarnessBase } from "../../src/index.ts";
import { testOutput } from "../schemas/fake-schema.ts";
import { FlowLockedTool } from "./FlowLockedTool.ts";

@Harness({ name: "flow-locked", tools: [FlowLockedTool], permissions: ["flow:secret"] })
export class FlowLockedHarness extends HarnessBase<string, z.infer<typeof testOutput>> {
  protected override readonly output = testOutput;
  protected override readonly finalizeRequest = "report now";

  protected instructions(): string {
    return "read the secret";
  }

  protected context(): string {
    return "a secret";
  }
}
