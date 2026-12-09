import { Service } from "@asenajs/ioc";
import type { QuotedOutput } from "../types/flow.ts";

@Service()
export class ExplodeStep {
  public execute(state: QuotedOutput) {
    if (state.quoted >= Number.NEGATIVE_INFINITY) throw new Error(`boom:${state.quoted}`);

    return {};
  }
}
