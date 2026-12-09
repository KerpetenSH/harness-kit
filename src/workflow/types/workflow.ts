import type { CommandSpec } from "../../cli/types/cli.ts";
import type { StepContext } from "../StepContext.ts";
import type { WorkflowEnd } from "../WorkflowEnd.ts";
import type { CompleteRunnableFlow, FlowSpec } from "./flow.ts";

export interface WorkflowSpec<Parts extends readonly PartClass[] = readonly PartClass[]> {
  readonly name: string;
  /** One plain sentence saying what the workflow does. */
  readonly description: string;
  /** The flow steps in run order. A workflow class may be listed too; its result joins the state. */
  readonly steps: Parts;
  readonly flow?: undefined;
  /** Makes the workflow a command a CLI can list; a workflow without it is internal. */
  readonly command?: CommandSpec;
}

export interface WorkflowDeclaration<Parts extends readonly PartClass[] = readonly PartClass[]> {
  readonly name?: string;
  readonly description: string;
  readonly steps: Parts;
  readonly flow?: undefined;
  readonly command?: CommandSpec;
}

export interface DefineWorkflowDeclaration {
  readonly name?: string;
  readonly description: string;
  readonly steps?: undefined;
  readonly flow?: undefined;
  readonly command?: CommandSpec;
}

export interface DefineWorkflowSpec {
  readonly name: string;
  readonly description: string;
  readonly steps?: undefined;
  readonly flow?: undefined;
  readonly command?: CommandSpec;
}

export type AnyWorkflowSpec = WorkflowSpec | FlowSpec | DefineWorkflowSpec;

export type AnyWorkflowDeclaration = WorkflowDeclaration | FlowSpec | DefineWorkflowDeclaration;

/** What a workflow runs: a step service or a nested `WorkflowBase`, seen from outside. */
export interface WorkflowPart {
  execute(state: never, context: StepContext): unknown;
}

export type PartClass = new () => WorkflowPart;

export interface RunningPart {
  readonly name?: string;
  execute(state: object, context: StepContext): unknown;
}

export type PartRegistry = ReadonlyMap<PartClass, RunningPart>;

export type PartInstance<Part> = Part extends new () => infer Instance ? Instance : never;

export type PartOutput<Part> =
  PartInstance<Part> extends { execute(state: never, context: StepContext): infer Output } ? Awaited<Output> : never;

/** The state a flow step or a workflow takes: the parameter type of its `execute`. */
export type NeedsOf<Part> =
  PartInstance<Part> extends { execute(state: infer State, context: StepContext): unknown } ? State : never;

/**
 * The fields a flow step adds: the return type of its `execute`, without an early end. A workflow adds its result.
 * Either is a plain object: the state keeps no getter or method of a class, and a workflow that runs refuses an
 * instance of one.
 */
export type AddsOf<Part> = Exclude<PartOutput<Part>, WorkflowEnd<unknown>>;

export type EndOf<Part> = Extract<PartOutput<Part>, WorkflowEnd<unknown>>;

/**
 * The state after a flow step ran: what it took plus what it added.
 */
export type After<Part> = NeedsOf<Part> & AddsOf<Part>;

export interface FlowStepNeedsMore<FlowStep, Missing> {
  readonly flowStepNeedsMore: readonly [FlowStep, Missing];
}

export interface FlowStepAddsTwice<FlowStep, Keys> {
  readonly flowStepAddsTwice: readonly [FlowStep, Keys];
}

export interface FlowStepEndsWithOtherResult<FlowStep> {
  readonly flowStepEndsWithOtherResult: FlowStep;
}

export interface NoStepAdds<Missing> {
  readonly noStepAdds: Missing;
}

/**
 * The step list has the type of an array, which names neither the flow steps nor their order, so the chain cannot be
 * checked. Keep the tuple type: write the list in the decorator, or declare it elsewhere with `as const`.
 */
export interface StepsNeedTupleType<Steps> {
  readonly stepsNeedTupleType: Steps;
}

export type EndCheck<Part, Result> = [EndOf<Part>] extends [WorkflowEnd<Result>]
  ? unknown
  : FlowStepEndsWithOtherResult<Part>;

/** The keys of every member of a union: `keyof` alone gives only the keys all members share. */
export type KeysOf<Type> = Type extends unknown ? keyof Type : never;

/**
 * `unknown` when the flow step fits after `State`, otherwise a marker type that names the flow step and the problem. A
 * flow step whose `execute` returns different fields on different paths adds a field twice when any of its paths adds
 * a field the state already has.
 */
export type Link<Part, State, Result> = [State] extends [NeedsOf<Part>]
  ? [KeysOf<State> & KeysOf<AddsOf<Part>>] extends [never]
    ? EndCheck<Part, Result>
    : FlowStepAddsTwice<Part, KeysOf<State> & KeysOf<AddsOf<Part>>>
  : FlowStepNeedsMore<Part, Exclude<keyof NeedsOf<Part>, keyof State>>;

/**
 * `unknown` when the flow steps run in a valid order from `State` to `Final`, otherwise the first marker type. `Parts`
 * is a tuple: a list whose type is an array, or a tuple that ends in a rest of unknown length, gives
 * `StepsNeedTupleType`.
 */
export type Chain<Parts extends readonly unknown[], State, Final, Result> = Parts extends readonly [
  infer Head,
  ...infer Rest,
]
  ? unknown extends Link<Head, State, Result>
    ? Chain<Rest, State & AddsOf<Head>, Final, Result>
    : Link<Head, State, Result>
  : number extends Parts["length"]
    ? StepsNeedTupleType<Parts>
    : [State] extends [Final]
      ? unknown
      : NoStepAdds<Exclude<keyof Final, keyof State>>;

export type FlowFactory = () => CompleteRunnableFlow;
