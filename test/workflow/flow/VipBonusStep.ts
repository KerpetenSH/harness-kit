import { FlowStep, FlowStepBase } from "../../../src/index.ts";
import type { VipBonusInput } from "../types/flow.ts";

@FlowStep({ name: "vip-bonus", description: "Adds a VIP bonus to a VIP quote." })
export class VipBonusStep extends FlowStepBase {
  public execute(state: VipBonusInput) {
    if (state.quoted === 0) return this.end({ summary: "zero-vip" });

    return { bonus: 25 };
  }
}
