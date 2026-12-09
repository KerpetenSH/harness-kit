import { Service } from "@asenajs/ioc";
import type { StepContext } from "../../../src/index.ts";
import type { BaseFlowInput } from "../types/flow.ts";

@Service()
export class AbortStep {
  public execute(_state: BaseFlowInput, context: StepContext) {
    return context.end({ summary: "aborted" });
  }
}
