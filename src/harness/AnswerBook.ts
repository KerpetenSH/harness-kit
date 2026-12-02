import { z } from "zod";
import { ToolError } from "../tool/ToolError.ts";
import type { ToolDeclaration, ToolOutcome } from "../tool/types/tool.ts";
import type { AnswerTool } from "./types/harness.ts";

/**
 * The answer of one harness run, which the model writes through tools while it works instead of in a separate final
 * call: a reviewer saves each finding as it confirms it, a judge submits its verdict. A harness that offers one
 * (`HarnessBase.answerBook`) builds a new book for every run, so runs at the same time never share one.
 *
 * A session of such a harness sends no answer format, on no call: the model writes plain text next to its tool calls,
 * every request of the session differs from the one before only by its new messages, and the tool phase ends when the
 * model replies without a tool call, or after the step in which the book became `complete()`. The answer is then
 * `answer()`, checked against the harness's output schema.
 */
export abstract class AnswerBook<Output> {
  /** The tools the model writes the answer with. Their names must differ from the harness's own tools. */
  public abstract readonly tools: readonly AnswerTool[];

  /** The answer written so far, or `undefined` when the model has not given one. */
  public abstract answer(): Output | undefined;

  /**
   * Whether the answer is complete, so that nothing the model could still do would change it. The run then ends after
   * the model step that completed it, with no further model call: the model is not asked for a closing reply. A book
   * whose answer grows call by call, such as a list of findings, never says so and leaves the ending to the model; a
   * book that takes one submission, such as a verdict, says so once it has it.
   */
  public complete(): boolean {
    return false;
  }

  public has(name: string): boolean {
    return this.tools.some((tool) => tool.name === name);
  }

  /** Runs one call: an input that `input` refuses and a `ToolError` of `run` are the call's error. */
  public call(name: string, raw: unknown): ToolOutcome {
    const tool = this.tools.find((each) => each.name === name);

    if (tool === undefined) return { ok: false, error: `unknown tool ${JSON.stringify(name)}` };

    const parsed = tool.input.safeParse(raw);

    if (!parsed.success) return { ok: false, error: `invalid input for ${name}: ${z.prettifyError(parsed.error)}` };

    try {
      return { ok: true, output: tool.run(parsed.data) };
    } catch (error) {
      if (error instanceof ToolError) return { ok: false, error: error.message };

      throw error;
    }
  }

  /** An answer tool with the input type of its schema. */
  protected tool<S extends z.ZodType>(declaration: ToolDeclaration<S>, run: (input: z.infer<S>) => string): AnswerTool {
    return { ...declaration, run };
  }
}
