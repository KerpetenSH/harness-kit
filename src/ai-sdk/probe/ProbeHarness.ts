import type { z } from "zod";
import { Harness } from "../../harness/Harness.decorator.ts";
import { HarnessBase } from "../../harness/HarnessBase.ts";
import { ProbeTool } from "./ProbeTool.ts";
import { probeOutput } from "./schemas/probe-schema.ts";

@Harness({ name: "self-check", tools: [ProbeTool], permissions: ["probe:run"] })
export class ProbeHarness extends HarnessBase<undefined, z.infer<typeof probeOutput>> {
  protected override readonly output = probeOutput;
  protected override readonly finalizeRequest = "report";

  protected instructions(): string {
    return "self-check";
  }

  protected context(): string {
    return "self-check";
  }
}
