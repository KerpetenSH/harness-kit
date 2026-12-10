import { defineComponent } from "@asenajs/ioc";
import { KitKinds } from "../container/KitKinds.ts";
import { kebabName } from "../harness-kit-utils.ts";
import { ClassMetadata } from "../metadata/ClassMetadata.ts";
import { isPermission } from "../permission/permission-utils.ts";
import type { ToolClass } from "../tool/types/tool.ts";
import type { HarnessBase } from "./HarnessBase.ts";
import type { HarnessDeclaration, HarnessSpec, StartupHarnessDeclaration } from "./types/harness.ts";

const SPECS = new ClassMetadata<HarnessSpec>("Harness");

/**
 * Marks a harness and registers it as a container component named `harness:<name>`. When `name` is omitted, it is
 * derived from the class name in kebab-case without any trailing `Harness` suffix. When `permissions` is omitted,
 * the kit derives them from the harness's tools at startup.
 */
export function Harness<Output = unknown>(declaration: HarnessDeclaration<Output> | StartupHarnessDeclaration<Output>) {
  const { name, permissions, output, finalizeRequest, toolsByGrant } = declaration;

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

    let listed: readonly ToolClass[] | undefined;
    let listing = false;

    const spec: HarnessSpec = {
      name: resolvedName,
      get tools(): readonly ToolClass[] {
        if (listed !== undefined) return listed;

        if (listing) {
          throw new Error(`harness ${resolvedName} reads its own tool list while its tools function gives that list`);
        }

        listing = true;

        let given: unknown;

        try {
          given = typeof declaration.tools === "function" ? declaration.tools() : declaration.tools;
        } finally {
          listing = false;
        }

        if (!Array.isArray(given)) {
          throw new Error(
            `harness ${resolvedName} has no tool list; tools is a list of tool classes or a function that returns one`,
          );
        }

        listed = [...given];

        return listed;
      },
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
