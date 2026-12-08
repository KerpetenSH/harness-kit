import { FlowBuilder } from "./FlowBuilder.ts";
import type { EmptyAdded } from "./types/checks.ts";
import type { FlowCondition, FlowNode, FlowSelector } from "./types/flow.ts";
import type { PartClass } from "./types/workflow.ts";

/** Starts a typed workflow definition taking `Input` and optionally declaring its final `Result` type. */
export function flow<Input extends object, Result = unknown>(): FlowBuilder<Input, Input, EmptyAdded, Result, never> {
  return new FlowBuilder<Input, Input, EmptyAdded, Result, never>([]);
}

/** Starts a reusable named sub-flow fragment requiring `Needs` from its host workflow state. */
export function fragment<Needs extends object, Result = unknown>(
  name: string,
): FlowBuilder<Needs, Needs, EmptyAdded, Result, never> {
  if (name.trim() === "") throw new Error("fragment name must not be empty");

  return new FlowBuilder<Needs, Needs, EmptyAdded, Result, never>([], name);
}

/** Creates a named pure state predicate; when written as a type guard it narrows the branch state. */
export function condition<const Name extends string, Needs, Narrowed extends Needs>(
  name: Name,
  test: (state: Needs) => state is Narrowed,
): FlowCondition<Name, (state: Needs) => state is Narrowed>;

export function condition<const Name extends string, Needs>(
  name: Name,
  test: (state: Needs) => boolean,
): FlowCondition<Name, (state: Needs) => boolean>;

export function condition(name: string, test: (state: never) => boolean): FlowCondition {
  return Object.freeze({ kind: "condition", name, test });
}

/** Creates a named pure selector returning a fixed union of branch keys. */
export function selector<const Name extends string, Needs, const Choice extends string>(
  name: Name,
  pick: (state: Needs) => Choice,
): FlowSelector<Name, (state: Needs) => Choice> {
  return Object.freeze({ kind: "selector", name, pick });
}

/** What `value` is when it is no plain object, for an error text; `undefined` for a plain object. */
export function notPlainObject(value: object): string | undefined {
  const prototype = Object.getPrototypeOf(value) as object | null;

  if (prototype === null || prototype === Object.prototype) return undefined;

  const ctorName = typeof prototype.constructor === "function" ? prototype.constructor.name : "";

  return ctorName === "" ? "an object with a prototype of its own" : `an instance of ${ctorName}`;
}

/** Validates that a numeric flow parameter (such as `max`, `attempts`, or `concurrency`) is a positive integer. */
export function assertPositiveInt(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive integer, got ${value}`);
  }
}

/** Converts a legacy linear `steps` array into sequential `FlowNode` entries for `FlowRunner` and `FlowTree`. */
export function stepsToNodes(steps: readonly PartClass[]): readonly FlowNode[] {
  return steps.map((part) => ({ kind: "step", part }));
}
