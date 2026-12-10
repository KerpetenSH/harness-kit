import { z } from "zod";
import { Use } from "../capability/Use.decorator.ts";
import { errorMessage, isToolName } from "../harness-kit-utils.ts";
import type { RunClass } from "../run/types/run.ts";
import { Tool } from "./Tool.decorator.ts";
import type {
  DefinedToolContext,
  JsonToolDefinition,
  NoUses,
  ToolClass,
  ToolContext,
  ToolDefinition,
  ToolJsonSchema,
  ToolUses,
} from "./types/tool.ts";

const TAKEN_USES: readonly string[] = ["execute", "constructor", "__proto__"];

function toolName(value: unknown): string {
  if (!isToolName(value)) {
    throw new Error(
      `a defined tool has the name ${String(JSON.stringify(value))}, which a model cannot call; a tool name is 1 to 64 letters, digits, _ or -`,
    );
  }

  return value;
}

function className(tool: string): string {
  const words = tool.split(/[^A-Za-z0-9]+/).filter(Boolean);

  return `${words.map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join("")}Tool`;
}

function inputSchema(tool: string, definition: object): z.ZodType {
  const input: unknown = Reflect.get(definition, "input");
  const json: unknown = Reflect.get(definition, "inputJsonSchema");

  if (input !== undefined && json !== undefined) {
    throw new Error(`tool ${tool} has an input and an inputJsonSchema; a tool has one of the two`);
  }

  if (input instanceof z.ZodType) return input;

  if (input !== undefined) throw new Error(`tool ${tool} has an input that is no zod schema`);

  if (json === undefined) throw new Error(`tool ${tool} has no input and no inputJsonSchema`);

  try {
    return z.fromJSONSchema(json as ToolJsonSchema);
  } catch (error) {
    throw new Error(`tool ${tool} has an input JSON Schema that cannot be read: ${errorMessage(error)}`);
  }
}

function useMap(tool: string, option: string, value: unknown): ToolUses {
  if (value === undefined) return {};

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`tool ${tool} has ${option} that are no object of capabilities by name`);
  }

  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new Error(`tool ${tool} names a use of ${option} by a symbol; a use has a text name`);
  }

  return value as ToolUses;
}

function useFields(tool: string, required: ToolUses, optional: ToolUses): readonly string[] {
  const fields = [...Object.keys(required), ...Object.keys(optional)];

  for (const field of fields) {
    if (TAKEN_USES.includes(field)) {
      throw new Error(`tool ${tool} names a use ${field}, a name its class already has`);
    }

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
  const name = toolName(definition.name);
  const { description } = definition;
  const body = definition.execute as (input: unknown, context: DefinedToolContext) => unknown;

  if (typeof body !== "function") throw new Error(`tool ${name} has no execute function`);

  const required = useMap(name, "uses", definition.uses);
  const optional = useMap(name, "optionalUses", definition.optionalUses);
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
