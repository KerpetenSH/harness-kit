import { Service } from "@asenajs/ioc";
import type { TaxInput } from "../types/flow.ts";

@Service()
export class TaxStep {
  public execute(state: TaxInput) {
    return { tax: Math.round(state.subtotal * 0.1) };
  }
}
