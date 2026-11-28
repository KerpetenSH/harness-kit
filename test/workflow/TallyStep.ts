import { FlowStep, FlowStepBase } from "../../src/index.ts";
import { Tally } from "./Tally.ts";
import type { OrderInput } from "./types/workflow.ts";

@FlowStep({ name: "tally", description: "Counts the items and returns an instance of a class." })
export class TallyStep extends FlowStepBase {
  public execute(state: OrderInput) {
    return new Tally(state.items);
  }
}
