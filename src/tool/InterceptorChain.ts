import type { LlmToolCall, LlmToolResult } from "../llm/types/llm.ts";
import type { InterceptedCall, ToolContext, ToolInterceptor, ToolOutcome } from "./types/tool.ts";

/**
 * The interceptors of one harness run, in the order they were given. A call passes every `before`, then the tool, then
 * every `after`. The first `before` that denies ends the call: the tool and every `after` are left out.
 */
export class InterceptorChain {
  private readonly interceptors: readonly ToolInterceptor[];

  public constructor(interceptors: readonly ToolInterceptor[]) {
    for (const [index, interceptor] of interceptors.entries()) {
      if (typeof interceptor?.name !== "string" || interceptor.name.trim() === "") {
        throw new Error(`the interceptor at entry ${index + 1} has no name`);
      }
    }

    this.interceptors = interceptors;
  }

  public async pass(
    call: LlmToolCall,
    context: ToolContext,
    execute: (call: LlmToolCall) => Promise<ToolOutcome>,
  ): Promise<InterceptedCall> {
    const rewrittenBy: string[] = [];
    let passed = call;

    for (const interceptor of this.interceptors) {
      if (interceptor.before === undefined) continue;

      const verdict: unknown = await interceptor.before(passed, context);

      if (this.holds(verdict, "deny") && typeof verdict.deny === "string") {
        return {
          result: { id: call.id, name: call.name, output: verdict.deny, isError: true },
          input: passed.input,
          deniedBy: interceptor.name,
          rewrittenBy,
        };
      }

      if (this.holds(verdict, "rewrite")) {
        passed = { id: call.id, name: call.name, input: verdict.rewrite };
        rewrittenBy.push(interceptor.name);

        continue;
      }

      if (this.holds(verdict, "allow") && verdict.allow === true) continue;

      throw new Error(
        `the interceptor ${interceptor.name} gave no verdict on a call of ${call.name}; before returns { allow: true }, { deny: text } or { rewrite: input }`,
      );
    }

    const outcome = await execute(passed);

    let result: LlmToolResult = outcome.ok
      ? { id: call.id, name: call.name, output: outcome.output, isError: false }
      : { id: call.id, name: call.name, output: outcome.error, isError: true };

    for (const interceptor of this.interceptors) {
      if (interceptor.after === undefined) continue;

      const changed: unknown = await interceptor.after(passed, result, context);

      if (!this.holds(changed, "output") || !this.holds(changed, "isError") || typeof changed.isError !== "boolean") {
        throw new Error(
          `the interceptor ${interceptor.name} gave no result for a call of ${call.name}; after returns the result it got or one with another output`,
        );
      }

      result = { id: call.id, name: call.name, output: changed.output, isError: changed.isError };
    }

    return { result, input: passed.input, deniedBy: undefined, rewrittenBy };
  }

  private holds<K extends string>(value: unknown, key: K): value is Record<K, unknown> {
    return typeof value === "object" && value !== null && key in value;
  }
}
