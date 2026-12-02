import type { z } from "zod";
import { Harness, HarnessBase } from "../../src/index.ts";
import { testOutput } from "../schemas/fake-schema.ts";
import { FlowSecretTool } from "./FlowSecretTool.ts";

@Harness({ name: "flow-secret", tools: [FlowSecretTool], permissions: ["flow:secret"] })
export class FlowSecretHarness extends HarnessBase<string, z.infer<typeof testOutput>> {
  protected override readonly output = testOutput;
  protected override readonly finalizeRequest = "report now";

  protected instructions(): string {
    return "read the secret";
  }

  protected context(): string {
    return "a secret";
  }
}
