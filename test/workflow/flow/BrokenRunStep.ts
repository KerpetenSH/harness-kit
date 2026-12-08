import { FlowStep, FlowStepBase, Use } from "../../../src/index.ts";
import { BrokenRun } from "./BrokenRun.ts";

@FlowStep({ name: "broken-run-step", description: "Needs BrokenRun, triggering a run build failure." })
export class BrokenRunStep extends FlowStepBase {
  @Use(BrokenRun)
  private readonly broken!: BrokenRun;

  public execute(_state: object) {
    return { unreachable: Boolean(this.broken) };
  }
}
