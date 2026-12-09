import { Service } from "@asenajs/ioc";
import type { PriceInput } from "../types/flow.ts";

@Service()
export class QuoteStep {
  public execute(state: PriceInput) {
    return { quoted: state.amount * 2 };
  }
}
