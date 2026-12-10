import type { z } from "zod";
import type { CapabilityUse } from "../../capability/types/capability.ts";
import type { LlmToolCall, LlmToolResult } from "../../llm/types/llm.ts";
import type { RunClass } from "../../run/types/run.ts";

export interface ToolDeclaration<S extends z.ZodType = z.ZodType> {
  readonly name?: string;
  readonly description: string;
  readonly input: S;
}

/** A tool's declaration and the capabilities its `@Use` fields use, base class fields first. */
export interface ToolSpec<S extends z.ZodType = z.ZodType> extends ToolDeclaration<S> {
  readonly name: string;
  readonly uses: readonly CapabilityUse[];
}

/**
 * What a tool call gets beside its input. `signal` aborts when the harness run stops waiting for the call: its step
 * deadline passed, or its caller cancelled the run.
 */
export interface ToolContext {
  readonly signal: AbortSignal;
}

export interface ToolHandler<S extends z.ZodType = z.ZodType> {
  execute(input: z.infer<S>, context: ToolContext): unknown;
}

export interface BoundTool {
  readonly spec: ToolSpec;
  readonly handler: ToolHandler;
}

export type ToolClass<S extends z.ZodType = z.ZodType> = new () => ToolHandler<S>;

export type ToolOutcome =
  | { readonly ok: true; readonly output: unknown }
  | { readonly ok: false; readonly error: string };

/** The capabilities a tool made with `defineTool` uses, each under the name its `execute` reads it by. */
export type ToolUses = Readonly<Record<string, RunClass>>;

/** A tool definition that names no capability. */
export type NoUses = Readonly<Record<never, RunClass>>;

/** What `execute` reads: an instance for each of `uses`, and for each of `optionalUses` an instance or `undefined`. */
export type UsedInstances<U extends ToolUses, O extends ToolUses> = {
  readonly [K in keyof U]: InstanceType<U[K]>;
} & { readonly [K in keyof O]: InstanceType<O[K]> | undefined };

/** What a tool made with `defineTool` gets beside its input: the tool context and the capabilities it uses. */
export interface DefinedToolContext<U extends ToolUses = ToolUses, O extends ToolUses = ToolUses> extends ToolContext {
  readonly uses: UsedInstances<U, O>;
}

/**
 * The parts every `defineTool` definition has. `uses` follow the rules of a required `@Use`, `optionalUses` those of
 * an optional one: a use reads its capability in the run of the call, checked against the run's grant.
 */
export interface ToolDefinitionParts<Input, U extends ToolUses, O extends ToolUses> {
  readonly name: string;
  readonly description: string;
  readonly uses?: U;
  readonly optionalUses?: O;
  readonly execute: (input: Input, context: DefinedToolContext<U, O>) => unknown;
}

/** A tool definition whose input is a Zod schema; `execute` gets the parsed input. */
export interface ToolDefinition<S extends z.ZodType, U extends ToolUses = NoUses, O extends ToolUses = NoUses>
  extends ToolDefinitionParts<z.infer<S>, U, O> {
  readonly input: S;
}

/** A JSON Schema as an MCP server or a plugin manifest gives it for a tool's input. */
export type ToolJsonSchema = Parameters<typeof z.fromJSONSchema>[0];

/** A tool definition whose input is a JSON Schema, converted once when the tool is defined. */
export interface JsonToolDefinition<U extends ToolUses = NoUses, O extends ToolUses = NoUses>
  extends ToolDefinitionParts<unknown, U, O> {
  readonly inputJsonSchema: ToolJsonSchema;
}

/** What `before` says about a tool call: let it run, refuse it with a text the model reads, or run it with another input. */
export type InterceptVerdict = { readonly allow: true } | { readonly deny: string } | { readonly rewrite: unknown };

/**
 * Stands around every tool call of a harness run. `before` gets the call before the tool runs; `after` gets what the
 * model would be sent and gives its `output` and `isError`; the call's id and name stay. One that throws ends the run.
 */
export interface ToolInterceptor {
  readonly name: string;
  before?(call: LlmToolCall, context: ToolContext): InterceptVerdict | Promise<InterceptVerdict>;
  after?(call: LlmToolCall, result: LlmToolResult, context: ToolContext): LlmToolResult | Promise<LlmToolResult>;
}

/** A tool call after its interceptors: what the model is sent, who refused it and who changed its input. */
export interface InterceptedCall {
  readonly result: LlmToolResult;
  readonly input: unknown;
  readonly deniedBy: string | undefined;
  readonly rewrittenBy: readonly string[];
}
