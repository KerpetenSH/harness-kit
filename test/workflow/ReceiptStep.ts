import { Inject, Service } from "@asenajs/ioc";
import type { After } from "../../src/index.ts";
import { OrderBook } from "./OrderBook.ts";
import type { OrderWorkflow } from "./OrderWorkflow.ts";
import type { ShopInput } from "./types/workflow.ts";

@Service()
export class ReceiptStep {
  @Inject(OrderBook)
  private readonly book!: OrderBook;

  public execute(state: ShopInput & After<typeof OrderWorkflow>) {
    this.book.ran.push(`receipt:${Object.keys(state).sort().join(",")}`);

    return { receipt: `${state.shop}: ${state.customer} owes ${state.total} (${state.note})` };
  }
}
