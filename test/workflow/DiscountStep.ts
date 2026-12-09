import { Inject, Service } from "@asenajs/ioc";
import type { After } from "../../src/index.ts";
import { OrderBook } from "./OrderBook.ts";
import type { PriceStep } from "./PriceStep.ts";

@Service()
export class DiscountStep {
  @Inject(OrderBook)
  private readonly book!: OrderBook;

  public async execute(state: After<typeof PriceStep>) {
    this.book.ran.push("discount");

    if (state.count < 3) return { discount: undefined };

    return { discount: { rate: 0.5, reason: `${state.count} items` } };
  }
}
