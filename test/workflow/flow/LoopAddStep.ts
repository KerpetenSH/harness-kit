import { Service } from "@asenajs/ioc";
import type { LoopIterInput } from "../types/flow.ts";

@Service()
export class LoopAddStep {
  public execute(state: LoopIterInput) {
    return { nextAcc: state.loop + 10 };
  }
}
