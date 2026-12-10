import { RunScope } from "../run/RunScope.ts";
import { Capability } from "./Capability.decorator.ts";
import type { CapabilityDefinition } from "./types/capability.ts";

function className(capability: string): string {
  const words = capability.split(/[^A-Za-z0-9]+/).filter(Boolean);

  return words.map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join("");
}

/**
 * Defines a capability without a class and gives its class, the same as a class marked with `@Capability`: a tool
 * takes it with `@Use` or in the `uses` of `defineTool`, and reads what `create` returned.
 */
export function defineCapability<T extends object>(definition: CapabilityDefinition<T>): new () => T {
  const { name, description, permission } = definition;

  function DefinedCapability(): T {
    if (definition.scope === "run") return definition.create(RunScope.current());

    return definition.create();
  }

  const made = DefinedCapability as unknown as new () => T;

  Object.defineProperty(made, "name", { value: className(name) });

  Capability({
    name,
    ...(description === undefined ? {} : { description }),
    ...(permission === undefined ? {} : { permission }),
    ...(definition.scope === undefined ? {} : { scope: definition.scope }),
  })(made);

  return made;
}
