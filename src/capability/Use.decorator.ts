import { RunKey } from "../run/RunKey.ts";
import { RunScope } from "../run/RunScope.ts";
import type { RunClass } from "../run/types/run.ts";
import { CapabilityUses } from "./CapabilityUses.ts";
import type { CapabilityUse, UseOptions, UseTarget } from "./types/capability.ts";

/**
 * Gives a field either the instance of `target` in the current run (a capability or run-scoped service) or the run
 * value identified by a typed `RunKey<T>`.
 */
export function Use(target: RunKey<unknown>): (owner: object, field: string | symbol) => void;
export function Use(target: RunClass, options?: UseOptions): (owner: object, field: string | symbol) => void;

export function Use(target: UseTarget, options: UseOptions = {}) {
  return (owner: object, field: string | symbol): void => {
    const name = String(field);

    if (target instanceof RunKey) {
      if (options.optional === true || options.required === false) {
        throw new Error(`@Use on the field ${name} takes a RunKey and cannot be optional`);
      }

      Object.defineProperty(owner, field, {
        get(this: object): unknown {
          return RunScope.value(this, name, target.key);
        },
        enumerable: true,
        configurable: false,
      });

      return;
    }

    if (typeof target !== "function") {
      throw new Error(`@Use on the field ${name} got no class; an import cycle leaves the class undefined`);
    }

    const required = options.optional === true ? false : options.required !== false;
    const use: CapabilityUse = { field: name, capability: target, required };

    CapabilityUses.onClass(owner.constructor, use);

    Object.defineProperty(owner, field, {
      get(this: object): unknown {
        return RunScope.read(this, use);
      },
      enumerable: true,
      configurable: false,
    });
  };
}
