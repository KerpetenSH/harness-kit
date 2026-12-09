import { Inject, Service } from "@asenajs/ioc";
import type { StepContext } from "../../src/index.ts";
import { OrderBook } from "./OrderBook.ts";
import type { OrderInput } from "./types/workflow.ts";

@Service()
export class ItemsStep {
  @Inject(OrderBook)
  private readonly book!: OrderBook;

  public async execute(state: OrderInput, context: StepContext) {
    this.book.ran.push("items");

    if (state.items.length === 0) return context.end({ total: 0, note: "empty" });

    return { count: state.items.length };
  }
}
