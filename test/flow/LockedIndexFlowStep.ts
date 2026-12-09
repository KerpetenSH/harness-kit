import { Inject, Service } from "@asenajs/ioc";
import { FlowLockedHarness } from "./FlowLockedHarness.ts";
import { FlowLog } from "./FlowLog.ts";
import type { GrantedInput } from "./types/flow.ts";

@Service()
export class LockedIndexFlowStep {
  @Inject(FlowLockedHarness)
  private readonly harness!: FlowLockedHarness;

  public execute(_state: GrantedInput) {
    FlowLog.events.push("flow step locked");

    return { harness: this.harness.spec.name };
  }
}
