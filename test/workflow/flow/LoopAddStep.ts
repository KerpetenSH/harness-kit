import { FlowStep, FlowStepBase } from "../../../src/index.ts";
import type { LoopIterInput } from "../types/flow.ts";

@FlowStep({ name: "loop-add", description: "Computes one step of the loop accumulator." })
export class LoopAddStep extends FlowStepBase {
  public execute(state: LoopIterInput) {
    return { nextAcc: state.loop + 10 };
  }
}
