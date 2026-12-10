import { z } from "zod";
import { Use } from "../capability/Use.decorator.ts";
import { errorMessage } from "../harness-kit-utils.ts";
import type { RunClass } from "../run/types/run.ts";
import { Tool } from "./Tool.decorator.ts";
import type {
  DefinedToolContext,
  JsonToolDefinition,
  NoUses,
  ToolClass,
  ToolContext,
  ToolDefinition,
  ToolUses,
} from "./types/tool.ts";

const TAKEN_USE = "execute";

function className(tool: string): string {
  const words = tool.split(/[^A-Za-z0-9]+/).filter(Boolean);

  return `${words.map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join("")}Tool`;
}

function inputSchema(tool: string, definition: ToolDefinition<z.ZodType> | JsonToolDefinition): z.ZodType {
  if ("input" in definition) return definition.input;

  try {
    return z.fromJSONSchema(definition.inputJsonSchema);
  } catch (error) {
    throw new Error(`tool ${tool} has an input JSON Schema that cannot be read: ${errorMessage(error)}`);
  }
}

function useFields(tool: string, required: ToolUses, optional: ToolUses): readonly string[] {
  const fields = [...Object.keys(required), ...Object.keys(optional)];

  for (const field of fields) {
    if (field === TAKEN_USE) throw new Error(`tool ${tool} names a use ${TAKEN_USE}, which is the name of its body`);

    if (Object.hasOwn(required, field) && Object.hasOwn(optional, field)) {
      throw new Error(`tool ${tool} names the use ${field} in uses and in optionalUses`);
    }
  }

  return fields;
}

/**
 * Defines a tool without a class and gives its class, the same as a class marked with `@Tool`: list it in
 * `@Harness({ tools })`. `uses` and `optionalUses` name its capabilities as `@Use` does; `execute` reads them.
 */
export function defineTool<S extends z.ZodType, U extends ToolUses = NoUses, O extends ToolUses = NoUses>(
  definition: ToolDefinition<S, U, O>,
): ToolClass<S>;

export function defineTool<U extends ToolUses = NoUses, O extends ToolUses = NoUses>(
  definition: JsonToolDefinition<U, O>,
): ToolClass;

export function defineTool(definition: ToolDefinition<z.ZodType> | JsonToolDefinition): ToolClass {
  const { name, description } = definition;
  const body = definition.execute as (input: unknown, context: DefinedToolContext) => unknown;
  const required: ToolUses = definition.uses ?? {};
  const optional: ToolUses = definition.optionalUses ?? {};
  const fields = useFields(name, required, optional);
  const input = inputSchema(name, definition);

  function DefinedTool(): void {}

  const made = DefinedTool as unknown as ToolClass;

  Object.defineProperty(made, "name", { value: className(name) });

  made.prototype.execute = function (this: object, parsed: unknown, context: ToolContext): unknown {
    const uses = {};

    for (const field of fields) {
      Object.defineProperty(uses, field, { get: (): unknown => Reflect.get(this, field), enumerable: true });
    }

    return body(parsed, { ...context, uses });
  };

  for (const [field, capability] of Object.entries(required)) Use(capability as RunClass)(made.prototype, field);

  for (const [field, capability] of Object.entries(optional)) {
    Use(capability as RunClass, { optional: true })(made.prototype, field);
  }

  Tool({ name, description, input })(made);

  return made;
}
