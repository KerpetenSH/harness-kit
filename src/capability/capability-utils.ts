import type { Run } from "../run/Run.ts";
import { RunScope } from "../run/RunScope.ts";
import { Capability } from "./Capability.decorator.ts";
import type { CapabilityDefinition } from "./types/capability.ts";

const DEFINED = new WeakSet<object>();

function className(capability: string): string {
  const words = capability.split(/[^A-Za-z0-9]+/).filter(Boolean);

  return words.map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join("");
}

/**
 * Defines a capability without a class. The class it gives is a token to list and to take with `@Use` or the `uses` of
 * `defineTool`; a use reads the object `create` returned, which is no instance of that class, so do not extend it.
 */
export function defineCapability<T extends object>(definition: CapabilityDefinition<T>): new () => T {
  const { name, description, permission, scope } = definition;
  const create = definition.create as (run?: Run) => T;

  if (typeof name !== "string" || name === "") {
    throw new Error(`a defined capability has the name ${String(JSON.stringify(name))}; a capability name is a text`);
  }

  if (typeof create !== "function") throw new Error(`capability ${name} has no create function`);

  if (scope !== undefined && scope !== "run") {
    throw new Error(`capability ${name} has the scope ${String(JSON.stringify(scope))}; a scope is "run" or left out`);
  }

  function DefinedCapability(): T {
    const created: unknown = scope === "run" ? create(RunScope.current()) : create();

    if ((typeof created !== "object" && typeof created !== "function") || created === null) {
      throw new Error(
        `the create of capability ${name} returned ${created === null ? "null" : typeof created}, not an object`,
      );
    }

    if (typeof Reflect.get(created, "then") === "function") {
      throw new Error(`the create of capability ${name} returned a promise; create is not async`);
    }

    return created as T;
  }

  const made = DefinedCapability as unknown as new () => T;

  Object.defineProperty(made, "name", { value: className(name) });

  DEFINED.add(made);

  Capability({
    name,
    ...(description === undefined ? {} : { description }),
    ...(permission === undefined ? {} : { permission }),
    ...(scope === undefined ? {} : { scope }),
  })(made);

  return made;
}

/** Whether `target` is a class `defineCapability` gave: one a run can build from its `create` without a container. */
export function isDefinedCapability(target: object): boolean {
  return DEFINED.has(target);
}
