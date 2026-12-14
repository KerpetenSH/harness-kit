import { capabilitySpec } from "../capability/Capability.decorator.ts";
import type { CapabilityUse } from "../capability/types/capability.ts";
import { harnessSpec } from "../harness/Harness.decorator.ts";
import type { HarnessClass } from "../harness/types/harness.ts";
import { UnmarkedClassError } from "../metadata/UnmarkedClassError.ts";
import { toolSpec } from "../tool/Tool.decorator.ts";
import type { UsedPermission } from "./types/wiring.ts";

/**
 * The effective permissions of `harness`: its explicit `permissions` list when declared, or the unique permissions
 * used by its tools' `@Use` capabilities.
 */
export function harnessPermissions(harness: HarnessClass): readonly string[] {
  const spec = harnessSpec(harness);

  if (spec.permissions !== undefined) return spec.permissions;

  const derived = new Set<string>();

  for (const toolClass of spec.tools) {
    if (toolClass === undefined) continue;

    try {
      for (const use of toolSpec(toolClass).uses) {
        try {
          const permission = capabilitySpec(use.capability).permission;

          if (permission !== undefined) derived.add(permission);
        } catch (error) {
          if (!(error instanceof UnmarkedClassError)) throw error;
        }
      }
    } catch (error) {
      if (!(error instanceof UnmarkedClassError)) throw error;
    }
  }

  return [...derived].sort();
}

/** The permission of the capability `tool` uses with `use`, or the problem when it is no `@Capability` or declares none. */
export function usedPermission(tool: string, use: CapabilityUse): UsedPermission {
  let permission: string | undefined;
  let name: string;

  try {
    ({ permission, name } = capabilitySpec(use.capability));
  } catch (error) {
    if (!(error instanceof UnmarkedClassError)) throw error;

    return {
      problem: `tool ${tool} uses ${use.capability.name} in its field ${use.field}, which is not marked with @Capability`,
    };
  }

  if (permission === undefined)
    return { problem: `tool ${tool} uses the capability ${name}, which declares no permission` };

  return { permission };
}
