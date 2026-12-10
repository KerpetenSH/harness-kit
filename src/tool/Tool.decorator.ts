import { defineComponent } from "@asenajs/ioc";
import { z } from "zod";
import { CapabilityUses } from "../capability/CapabilityUses.ts";
import { KitKinds } from "../container/KitKinds.ts";
import { isToolName, snakeName } from "../harness-kit-utils.ts";
import { ClassMetadata } from "../metadata/ClassMetadata.ts";
import { ToolError } from "./ToolError.ts";
import type { ToolContext, ToolDeclaration, ToolHandler, ToolSpec } from "./types/tool.ts";

const SPECS = new ClassMetadata<ToolSpec>("Tool");

/**
 * Marks a tool and registers it as a container component named `tool:<name>`. When `name` is omitted, it is derived
 * from the class name in snake_case without any trailing `Tool` suffix. A name is 1 to 64 letters, digits, `_` or `-`.
 */
export function Tool<S extends z.ZodType>(declaration: ToolDeclaration<S>) {
  return (target: new () => ToolHandler<S>): void => {
    const resolvedName = declaration.name ?? snakeName(target.name, "Tool");

    if (!isToolName(resolvedName)) {
      throw new Error(
        `tool ${JSON.stringify(resolvedName)} of ${target.name} has a name a model cannot call; a tool name is 1 to 64 letters, digits, _ or -`,
      );
    }

    const run = target.prototype.execute as (input: z.infer<S>, context: ToolContext) => unknown;

    target.prototype.execute = function (this: ToolHandler<S>, raw: unknown, context: ToolContext): unknown {
      const parsed = declaration.input.safeParse(raw);

      if (!parsed.success) throw new ToolError(`invalid input for ${resolvedName}: ${z.prettifyError(parsed.error)}`);

      return run.call(this, parsed.data, context);
    };

    SPECS.set(target, { ...declaration, name: resolvedName, uses: CapabilityUses.of(target) });
    defineComponent(KitKinds.TOOL, `tool:${resolvedName}`)(target);
  };
}

export function toolSpec(target: object): ToolSpec {
  return SPECS.get(target);
}
