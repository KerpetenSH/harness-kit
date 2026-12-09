import { Inject, Service } from "@asenajs/ioc";
import type { After } from "../../src/index.ts";
import type { DiscountStep } from "./DiscountStep.ts";
import { OrderBook } from "./OrderBook.ts";

@Service()
export class TotalStep {
  @Inject(OrderBook)
  private readonly book!: OrderBook;

  public execute(state: After<typeof DiscountStep>) {
    this.book.ran.push("total");

    const sum = state.prices.reduce((total, price) => total + price, 0);

    return { total: sum * (1 - (state.discount?.rate ?? 0)) };
  }
}
