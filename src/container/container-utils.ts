import {
  type Class,
  ComponentConstants,
  type Container,
  getChainedTypedMetadata,
  getOwnTypedMetadata,
} from "@asenajs/ioc";
import { CapabilityUses } from "../capability/CapabilityUses.ts";
import { harnessSpec } from "../harness/Harness.decorator.ts";
import { UnmarkedClassError } from "../metadata/UnmarkedClassError.ts";
import type { RunClass } from "../run/types/run.ts";
import { toolSpec } from "../tool/Tool.decorator.ts";
import { FlowTree } from "../workflow/FlowTree.ts";
import type { PartClass } from "../workflow/types/workflow.ts";
import { workflowSpec } from "../workflow/Workflow.decorator.ts";
import type { ComponentOverride, DefineHolder } from "./types/container.ts";

/** Creates a typed test/component override entry for `HarnessApplication.create({ overrides })`. */
export function override<T extends object>(target: RunClass<T>, instance: Pick<T, keyof T>): ComponentOverride {
  return { target, instance };
}

/** The name the class is registered under in the container; `undefined` when it is not a component of the container. */
export function registeredName(container: Container, target: object): string | undefined {
  const name = getOwnTypedMetadata<string>(ComponentConstants.NameKey, target);

  return name !== undefined && container.has(name) ? name : undefined;
}

/**
 * Every class that `owner` takes with `@Use`, and through those every class a run component takes in turn, that is
 * not registered in the container, as one problem each. `label` names the owner in its problems, like `tool grep`.
 */
export function unregisteredUses(container: Container, owner: object, label: string): readonly string[] {
  const problems: string[] = [];
  const seen = new Set<object>();

  const visit = (holder: object, name: string): void => {
    for (const use of CapabilityUses.of(holder)) {
      if (registeredName(container, use.capability) === undefined) {
        problems.push(
          `${name} uses ${use.capability.name} in its field ${use.field}, which is not registered in the container`,
        );

        continue;
      }

      if (seen.has(use.capability)) continue;

      seen.add(use.capability);
      visit(use.capability, use.capability.name);
    }
  };

  visit(owner, label);

  return problems;
}

function readOptionalSpec<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if (error instanceof UnmarkedClassError) return undefined;

    throw error;
  }
}

function resolveOverrideMap(
  overrides: Readonly<Record<string, object>> | readonly ComponentOverride[],
): Record<string, object> {
  if (!Array.isArray(overrides)) return { ...(overrides as Readonly<Record<string, object>>) };

  const mapped: Record<string, object> = {};

  for (const entry of overrides as readonly ComponentOverride[]) {
    const name = getOwnTypedMetadata<string>(ComponentConstants.NameKey, entry.target);

    if (name === undefined) {
      throw new Error(`cannot override ${entry.target.name}: the class is not marked with a component decorator`);
    }

    mapped[name] = entry.instance;
  }

  return mapped;
}

function isKitPart(target: Class): boolean {
  const name = getOwnTypedMetadata<string>(ComponentConstants.NameKey, target);

  return (
    name === "harness-kit:run-guard" ||
    name === "harness-kit:harness-registry" ||
    name === "harness-kit:workflow-registry" ||
    name === "harness-kit:capability-registry"
  );
}

/**
 * Walks `roots` through `@Workflow` flow trees, `@Harness` tools, `@Use` capabilities, and `@Inject` class
 * dependencies, returning all reachable decorated classes in discovery order.
 */
export function discoverComponents(roots: readonly Class[]): readonly Class[] {
  const found: Class[] = [];
  const visited = new Set<Class>();
  const queue: Class[] = [...roots];

  for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
    if (visited.has(current)) continue;

    visited.add(current);
    found.push(current);

    const wfSpec = readOptionalSpec(() => workflowSpec(current));

    if (wfSpec !== undefined) {
      for (const place of new FlowTree(current as PartClass).places()) {
        if (!visited.has(place.part)) queue.push(place.part);
      }

      if (wfSpec.flow === undefined && wfSpec.steps === undefined) {
        const proto = current.prototype as DefineHolder | undefined;

        if (typeof proto?.define === "function") {
          const dummy = Object.create(proto) as DefineHolder;
          const built = dummy.define?.();

          if (built !== undefined && built !== null && typeof built === "object" && "nodes" in built) {
            for (const place of new FlowTree(built as never).places()) {
              if (!visited.has(place.part)) queue.push(place.part);
            }
          }
        }
      }
    }

    const hSpec = readOptionalSpec(() => harnessSpec(current));

    if (hSpec !== undefined) {
      for (const tool of hSpec.tools) {
        if (tool !== undefined && !visited.has(tool)) queue.push(tool);
      }
    }

    for (const use of CapabilityUses.of(current)) {
      if (!visited.has(use.capability as Class)) queue.push(use.capability as Class);
    }

    const deps = getChainedTypedMetadata<Record<string, Class | undefined>>(
      ComponentConstants.DependencyClassKey,
      current,
    );

    for (const dep of Object.values(deps)) {
      if (dep !== undefined && !isKitPart(dep) && !visited.has(dep)) queue.push(dep);
    }
  }

  return found;
}

export function normalizeOverrides(
  overrides: Readonly<Record<string, object>> | readonly ComponentOverride[] | undefined,
): Record<string, object> | undefined {
  return overrides === undefined ? undefined : resolveOverrideMap(overrides);
}

/** Reads the tool list of every harness among `components`, so a list given by a function is fixed, or refused, now. */
export function readToolLists(components: readonly Class[]): void {
  for (const component of components) readOptionalSpec(() => harnessSpec(component))?.tools;
}

/** One problem for every tool name that two of `components` share; a tool name is unique in a program. */
export function toolNameClashes(components: readonly Class[]): readonly string[] {
  const owners = new Map<string, Class>();
  const problems: string[] = [];

  for (const component of components) {
    const name = readOptionalSpec(() => toolSpec(component))?.name;

    if (name === undefined) continue;

    const first = owners.get(name);

    if (first === undefined) owners.set(name, component);
    else problems.push(`two tools are named ${name}: ${first.name} and ${component.name}`);
  }

  return problems;
}
