import { Service } from "@asenajs/ioc";
import type { StrictInput } from "./types/flow.ts";

@Service()
export class StrictStep {
  public execute(state: StrictInput) {
    if (state.crash === true) throw new Error("the strict flow step crashed");

    return { passed: true };
  }
}
