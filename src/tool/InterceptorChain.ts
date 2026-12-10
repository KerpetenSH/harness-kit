import type { LlmToolCall, LlmToolResult } from "../llm/types/llm.ts";
import type { InterceptedCall, ToolContext, ToolInterceptor, ToolOutcome } from "./types/tool.ts";

/**
 * The interceptors of one harness run, in order. A call passes every `before`, then the tool, then every `after`. The
 * first deny ends the call. Once the call's signal is aborted, no further interceptor and no tool is started.
 */
export class InterceptorChain {
  private static readonly VERDICTS = ["allow", "deny", "rewrite"] as const;

  private static readonly STOPPED = "the call was stopped before its tool ran";

  private readonly interceptors: readonly ToolInterceptor[];

  public constructor(interceptors: readonly ToolInterceptor[]) {
    if (!Array.isArray(interceptors)) throw new Error("the interceptors of a run are a list of interceptors");

    for (const [index, interceptor] of interceptors.entries()) {
      if (typeof interceptor?.name !== "string" || interceptor.name.trim() === "") {
        throw new Error(`the interceptor at entry ${index + 1} has no name`);
      }
    }

    this.interceptors = [...interceptors];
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

      if (context.signal.aborted) return this.stopped(passed, rewrittenBy);

      const verdict: unknown = await interceptor.before(passed, context);
      const said = InterceptorChain.VERDICTS.filter((kind) => this.holds(verdict, kind));

      if (said.length !== 1) throw new Error(this.noVerdict(interceptor, call));

      if (this.holds(verdict, "deny")) {
        if (typeof verdict.deny !== "string") throw new Error(this.noVerdict(interceptor, call));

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

      if (!this.holds(verdict, "allow") || verdict.allow !== true) throw new Error(this.noVerdict(interceptor, call));
    }

    if (context.signal.aborted) return this.stopped(passed, rewrittenBy);

    const outcome = await execute(passed);

    let result: LlmToolResult = outcome.ok
      ? { id: call.id, name: call.name, output: outcome.output, isError: false }
      : { id: call.id, name: call.name, output: outcome.error, isError: true };

    for (const interceptor of this.interceptors) {
      if (interceptor.after === undefined) continue;

      if (context.signal.aborted) return { result, input: passed.input, deniedBy: undefined, rewrittenBy };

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

  private stopped(call: LlmToolCall, rewrittenBy: readonly string[]): InterceptedCall {
    return {
      result: { id: call.id, name: call.name, output: InterceptorChain.STOPPED, isError: true },
      input: call.input,
      deniedBy: undefined,
      rewrittenBy,
    };
  }

  private noVerdict(interceptor: ToolInterceptor, call: LlmToolCall): string {
    return `the interceptor ${interceptor.name} gave no verdict on a call of ${call.name}; before returns { allow: true }, { deny: text } or { rewrite: input }`;
  }

  private holds<K extends string>(value: unknown, key: K): value is Record<K, unknown> {
    return typeof value === "object" && value !== null && key in value;
  }
}
