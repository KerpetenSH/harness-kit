import { OnFlowStart, RunService } from "../../../src/index.ts";

@RunService("flow-hook-tracker")
export class FlowHookTracker {
  public readonly started: string[] = [];

  @OnFlowStart({ type: "workflow" })
  public record(): void {
    this.started.push("hook");
  }
}
