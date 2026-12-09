import { Service } from "@asenajs/ioc";
import type { StepContext } from "../../../src/index.ts";
import type { VipBonusInput } from "../types/flow.ts";

@Service()
export class VipBonusStep {
  public execute(state: VipBonusInput, context: StepContext) {
    if (state.quoted === 0) return context.end({ summary: "zero-vip" });

    return { bonus: 25 };
  }
}
