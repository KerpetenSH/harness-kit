import type { OrderInput } from "./types/workflow.ts";

/** An order input that is an instance of a class: `customer` is a getter of the prototype, not a field of its own. */
export class Basket implements OrderInput {
  public readonly items: readonly string[];

  public constructor(items: readonly string[]) {
    this.items = items;
  }

  public get customer(): string {
    return "Ada";
  }
}
