import { Inject, Service } from "@asenajs/ioc";
import type { After } from "../../src/index.ts";
import type { ItemsStep } from "./ItemsStep.ts";
import { OrderBook } from "./OrderBook.ts";

@Service()
export class PriceStep {
  @Inject(OrderBook)
  private readonly book!: OrderBook;

  public execute(state: After<typeof ItemsStep>) {
    this.book.ran.push("price");

    const prices = state.items.map((item) => {
      const price = this.book.prices[item];

      if (price === undefined) throw new RangeError(`no price for ${item}`);

      return price;
    });

    return { prices };
  }
}
