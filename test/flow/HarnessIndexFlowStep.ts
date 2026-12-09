import { Inject, Service } from "@asenajs/ioc";
import { FlowSecretHarness } from "./FlowSecretHarness.ts";
import type { GrantedInput } from "./types/flow.ts";

@Service()
export class HarnessIndexFlowStep {
  @Inject(FlowSecretHarness)
  private readonly harness!: FlowSecretHarness;

  public execute(_state: GrantedInput) {
    return { harness: this.harness.spec.name };
  }
}
