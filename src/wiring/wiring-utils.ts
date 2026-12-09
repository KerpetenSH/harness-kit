import { capabilitySpec } from "../capability/Capability.decorator.ts";
import { harnessSpec } from "../harness/Harness.decorator.ts";
import type { HarnessClass } from "../harness/types/harness.ts";
import { UnmarkedClassError } from "../metadata/UnmarkedClassError.ts";
import { toolSpec } from "../tool/Tool.decorator.ts";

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
