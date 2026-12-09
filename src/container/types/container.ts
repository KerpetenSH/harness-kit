import type { Class, IocLogger } from "@asenajs/ioc";
import type { Io } from "../../cli/types/cli.ts";
import type { PermissionGroupSet } from "../../permission/PermissionGroupSet.ts";
import type { RunClass } from "../../run/types/run.ts";
import type { KitNames } from "../KitNames.ts";

/** The type of each value the kit injects by name; a program registers its instances under these names. */
export interface KitInstances {
  readonly [KitNames.IO]: Io;
  readonly [KitNames.PERMISSION_GROUPS]: PermissionGroupSet;
}

/** A compile-time typed replacement for a registered component class, created with `override(Class, fake)`. */
export interface ComponentOverride {
  readonly target: RunClass;
  readonly instance: object;
}

/**
 * What a program gives the kit to build its container. `entries` are root workflow or harness classes whose
 * dependencies (`tools`, flow steps, `@Use`, `@Inject`) are discovered automatically. `components` lists additional
 * classes explicitly. At least one of `entries` or `components` must be non-empty.
 */
export interface HarnessApplicationOptions {
  readonly entries?: readonly Class[];
  readonly components?: readonly Class[];
  readonly io?: Io;
  readonly permissionGroups?: PermissionGroupSet;
  readonly instances?: Readonly<Record<string, unknown>>;
  readonly overrides?: Readonly<Record<string, object>> | readonly ComponentOverride[];
  readonly logger?: IocLogger;
}

export interface DefineHolder {
  define?: () => unknown;
}

/**
 * One way a class reaches another when a workflow starts: through `@Use`, `@Inject` or a harness's tool list. `gate` is
 * the capability of a tool's `@Use`, followed only when the run's grant gives its permission.
 */
export interface FlowEdge {
  readonly target: RunClass;
  readonly gate: RunClass | undefined;
}
