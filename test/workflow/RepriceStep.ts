import { Service } from "@asenajs/ioc";
import type { After } from "../../src/index.ts";
import type { PriceStep } from "./PriceStep.ts";
import type { Repriced } from "./types/workflow.ts";

@Service()
export class RepriceStep {
  public execute(state: After<typeof PriceStep>): Repriced {
    if (state.prices.length > 2) return { prices: state.prices.map((price) => price - 1) };

    return { repriced: false };
  }
}
