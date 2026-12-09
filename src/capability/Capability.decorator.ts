import { defineComponent, Scope } from "@asenajs/ioc";
import { KitKinds } from "../container/KitKinds.ts";
import { kebabName } from "../harness-kit-utils.ts";
import { ClassMetadata } from "../metadata/ClassMetadata.ts";
import { isPermission } from "../permission/permission-utils.ts";
import type { CapabilityClass, CapabilityDeclaration, CapabilitySpec } from "./types/capability.ts";

const SPECS = new ClassMetadata<CapabilitySpec>("Capability");

/**
 * Marks a capability and registers it as a container component named `capability:<name>`. When `name` is omitted, it
 * is derived from the class name in kebab-case. With `scope: "run"` it is a run component: a run builds it once, for
 * the tools, flow steps and run components that take it with `@Use`, and it reads the values of its run with
 * `@Use(runKey)`. Without a scope it is a singleton of the program.
 */
export function Capability(declaration: CapabilityDeclaration = {}) {
  const { permission } = declaration;

  if (permission !== undefined && !isPermission(permission)) {
    throw new Error(
      `capability ${declaration.name ?? "(unnamed)"} declares the permission ${JSON.stringify(permission)}; a permission is lowercase words joined by colons, like repo:read`,
    );
  }

  return (target: CapabilityClass): void => {
    const resolvedName = declaration.name ?? kebabName(target.name);

    const spec: CapabilitySpec = {
      name: resolvedName,
      description: declaration.description ?? "",
      ...(permission === undefined ? {} : { permission }),
      ...(declaration.scope === undefined ? {} : { scope: declaration.scope }),
    };

    const inherited = SPECS.find(Object.getPrototypeOf(target) as object);

    if (inherited !== undefined && inherited.permission !== permission) {
      throw new Error(
        `capability ${spec.name} extends ${inherited.name} and must declare the same permission (${inherited.permission ?? "none"}), not ${permission ?? "none"}`,
      );
    }

    SPECS.set(target, spec);

    const name = `capability:${spec.name}`;

    if (spec.scope === "run") defineComponent(KitKinds.RUN, { name, scope: Scope.PROTOTYPE })(target);
    else defineComponent(KitKinds.CAPABILITY, name)(target);
  };
}

/** The spec of a capability class: its own, or that of its nearest marked base class, as for a test double. */
export function capabilitySpec(target: object): CapabilitySpec {
  return SPECS.nearest(target);
}
