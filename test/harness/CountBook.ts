import type { z } from "zod";
import { AnswerBook, type AnswerTool, ToolError } from "../../src/index.ts";
import { addInput, type testOutput } from "../schemas/fake-schema.ts";

/**
 * An answer book whose answer is the sum of the numbers the model added, or none before the first add. With `fullAt`
 * the answer is complete once the sum reaches it.
 */
export class CountBook extends AnswerBook<z.infer<typeof testOutput>> {
  public readonly tools: readonly AnswerTool[];
  private readonly fullAt: number | undefined;
  private total: number | undefined;

  public constructor(name = "add", fullAt?: number) {
    super();

    this.fullAt = fullAt;

    this.tools = [
      this.tool({ name, description: "add a number to the answer", input: addInput }, (input) => {
        if (input.n < 0) throw new ToolError("only numbers from 0 up");

        this.total = (this.total ?? 0) + input.n;

        return `the answer is now ${this.total}`;
      }),
    ];
  }

  public override complete(): boolean {
    return this.fullAt !== undefined && this.total !== undefined && this.total >= this.fullAt;
  }

  public answer(): z.infer<typeof testOutput> | undefined {
    return this.total === undefined ? undefined : { n: this.total };
  }
}
