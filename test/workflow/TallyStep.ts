import { Service } from "@asenajs/ioc";
import { Tally } from "./Tally.ts";
import type { OrderInput } from "./types/workflow.ts";

@Service()
export class TallyStep {
  public execute(state: OrderInput) {
    return new Tally(state.items);
  }
}
