import { defineComponent } from "@asenajs/ioc";
import { KitKinds } from "../container/KitKinds.ts";
import { kebabName } from "../harness-kit-utils.ts";
import { ClassMetadata } from "../metadata/ClassMetadata.ts";
import { isPermission } from "../permission/permission-utils.ts";
import type { HarnessBase } from "./HarnessBase.ts";
import type { HarnessDeclaration, HarnessSpec } from "./types/harness.ts";

const SPECS = new ClassMetadata<HarnessSpec>("Harness");

/**
 * Marks a harness and registers it as a container component named `harness:<name>`. When `name` is omitted, it is
 * derived from the class name in kebab-case without any trailing `Harness` suffix. When `permissions` is omitted,
 * the kit derives them from the harness's tools at startup.
 */
export function Harness<Output = unknown>(declaration: HarnessDeclaration<Output>) {
  const { name, permissions, tools, output, finalizeRequest, toolsByGrant } = declaration;

  if (permissions !== undefined) {
    if (!Array.isArray(permissions)) throw new Error(`harness ${name ?? "(unnamed)"} needs a permissions list`);

    const seen = new Set<string>();

    for (const permission of permissions) {
      if (!isPermission(permission)) {
        throw new Error(
          `harness ${name ?? "(unnamed)"} lists the permission ${JSON.stringify(permission)}; a permission is lowercase words joined by colons, like repo:read`,
        );
      }

      if (seen.has(permission)) {
        throw new Error(`harness ${name ?? "(unnamed)"} lists the permission ${permission} twice`);
      }

      seen.add(permission);
    }
  }

  return (target: abstract new (...args: never[]) => HarnessBase): void => {
    const resolvedName = name ?? kebabName(target.name, "Harness");

    const spec: HarnessSpec = {
      name: resolvedName,
      tools,
      ...(permissions === undefined ? {} : { permissions }),
      ...(output === undefined ? {} : { output }),
      ...(finalizeRequest === undefined ? {} : { finalizeRequest }),
      ...(toolsByGrant === true ? { toolsByGrant } : {}),
    };

    SPECS.set(target, spec);
    defineComponent(KitKinds.HARNESS, `harness:${resolvedName}`)(target);
  };
}

export function harnessSpec(target: object): HarnessSpec {
  return SPECS.get(target);
}
