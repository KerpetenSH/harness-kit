import type { CommandSpec } from "../../cli/types/cli.ts";
import type { StepContext } from "../StepContext.ts";
import type { AddsOf, NeedsOf, PartClass } from "./workflow.ts";

/** A named pure predicate over a slice of workflow state. */
export interface FlowCondition<
  Name extends string = string,
  Test extends (state: never) => boolean = (state: never) => boolean,
> {
  readonly kind: "condition";
  readonly name: Name;
  readonly test: Test;
}

/** A named pure selector returning one of a fixed union of branch names. */
export interface FlowSelector<
  Name extends string = string,
  Pick extends (state: never) => string = (state: never) => string,
> {
  readonly kind: "selector";
  readonly name: Name;
  readonly pick: Pick;
}

/** Result metadata stored when a `.loop()` finishes. */
export interface LoopOutcome<Acc> {
  readonly value: Acc;
  readonly iterations: number;
  readonly stoppedBy: "condition" | "max";
}

export interface StepNode {
  readonly kind: "step";
  readonly part: PartClass;
  readonly inputMap?: (state: object) => object;
  readonly asKey?: string;
}

export interface DeriveNode {
  readonly kind: "derive";
  readonly name: string;
  readonly fn: (state: object, context: StepContext) => unknown;
}

export interface WhenNode {
  readonly kind: "when";
  readonly label: string;
  readonly predicate: (state: object) => boolean;
  readonly steps: readonly FlowNode[];
}

export interface IfElseNode {
  readonly kind: "if-else";
  readonly label: string;
  readonly predicate: (state: object) => boolean;
  readonly thenSteps: readonly FlowNode[];
  readonly elseSteps: readonly FlowNode[];
}

export interface ChooseNode {
  readonly kind: "choose";
  readonly label: string;
  readonly pick: (state: object) => string;
  readonly branches: Readonly<Record<string, readonly FlowNode[]>>;
}

export interface EndNode {
  readonly kind: "end";
  readonly label: string;
  readonly part?: PartClass;
  readonly fn?: (state: object) => unknown | Promise<unknown>;
}

export interface ParallelNode {
  readonly kind: "parallel";
  readonly label: string;
  readonly scoped: boolean;
  readonly concurrency?: number;
  readonly branches: Readonly<Record<string, readonly FlowNode[]>>;
}

export interface LoopNode {
  readonly kind: "loop";
  readonly label: string;
  readonly max: number;
  readonly asKey: string;
  readonly init: (state: object) => unknown;
  readonly whileFn: (acc: unknown, state: object) => boolean;
  readonly body: readonly FlowNode[];
  readonly next: (state: object) => unknown;
}

export interface ForEachNode {
  readonly kind: "for-each";
  readonly label: string;
  readonly asKey: string;
  readonly concurrency?: number;
  readonly items: (state: object) => readonly unknown[];
  readonly body: readonly FlowNode[];
  readonly collect: (state: object) => unknown;
}

export interface TryNode {
  readonly kind: "try";
  readonly label: string;
  readonly body: readonly FlowNode[];
  readonly whenError?: (error: unknown) => boolean;
  readonly catchFn: (error: unknown, state: object) => object | Promise<object>;
}

export interface RetryNode {
  readonly kind: "retry";
  readonly label: string;
  readonly attempts: number;
  readonly backoffMs?: number;
  readonly whenError?: (error: unknown) => boolean;
  readonly body: readonly FlowNode[];
}

export interface FragmentNode {
  readonly kind: "fragment";
  readonly name: string;
  readonly steps: readonly FlowNode[];
  readonly inputMap?: (state: object) => object;
  readonly asKey?: string;
}

export type FlowNode =
  | StepNode
  | DeriveNode
  | WhenNode
  | IfElseNode
  | ChooseNode
  | EndNode
  | ParallelNode
  | LoopNode
  | ForEachNode
  | TryNode
  | RetryNode
  | FragmentNode;

/** Phantom type marker for a branch that reaches its end and may continue. */
export interface GoingBranch<Added, Result, EndResults = never> {
  readonly _branchKind: "going";
  readonly _added: () => Added;
  readonly _result: (result: Result) => Result;
  readonly _endResults: () => EndResults;
  readonly nodes: readonly FlowNode[];
}

/** Phantom type marker for a branch where every path has ended via `.end()`. */
export interface EndedBranch<Result, EndResults = Result> {
  readonly _branchKind: "ended";
  readonly _result: (result: Result) => Result;
  readonly _endResults: () => EndResults;
  readonly nodes: readonly FlowNode[];
}

export type BranchOutcome<Result, EndResults = Result> =
  | GoingBranch<unknown, Result, EndResults>
  | EndedBranch<Result, EndResults>;

export interface AnyRunnableFlow {
  readonly nodes: readonly FlowNode[];
  readonly finishFn?: (state: object) => unknown;
}

export interface CompleteRunnableFlow extends AnyRunnableFlow {
  readonly _complete: true;
}

export interface FlowSpec<FlowDef = CompleteRunnableFlow> {
  readonly name?: string;
  readonly description: string;
  readonly flow: FlowDef;
  readonly steps?: undefined;
  readonly command?: CommandSpec;
}

export interface FlowPlace {
  readonly part: PartClass;
  readonly place: string;
}

export interface TreeEntry {
  readonly label: string;
  readonly children: readonly TreeEntry[];
}

export interface FlowDescription {
  readonly name: string;
  readonly nodes: readonly FlowNode[];
  readonly hasFinish: boolean;
}

export interface MermaidContext {
  readonly lines: string[];
  readonly nextId: (prefix: string) => string;
  readonly visited: Set<PartClass>;
}

export interface FlowEnding {
  readonly result: unknown;
}

export interface ExecutionScope {
  readonly workflowName: string;
  state: object;
  added: Record<string, unknown>;
}

export interface ParallelBranchOutcome {
  readonly branchName: string;
  readonly ending: FlowEnding | undefined;
  readonly added: Record<string, unknown>;
}

export interface ForEachItemOutcome {
  readonly ending: FlowEnding | undefined;
  readonly value: unknown;
}

export interface FragmentTarget extends AnyRunnableFlow {
  readonly fragmentName: string | undefined;
}

export interface StepAsOptions<As extends string> {
  readonly as: As;
  readonly input?: undefined;
}

export interface StepMappedOptions<State, Part, As extends string | undefined = undefined> {
  readonly input: (state: State) => NeedsOf<NoInfer<Part>>;
  readonly as?: As;
}

export interface StepImplOptions {
  readonly input?: ((state: never) => object) | undefined;
  readonly as?: string | undefined;
}

export interface FragmentAsOptions<As extends string> {
  readonly as: As;
  readonly input?: undefined;
}

export interface FragmentMappedOptions<State, FragNeeds, As extends string | undefined = undefined> {
  readonly input: (state: State) => NoInfer<FragNeeds>;
  readonly as?: As;
}

export interface IfElseBranches<YesState extends object, NoState extends object, Result, YesOut, NoOut> {
  readonly yes: (branch: import("./checks.ts").BranchBuilder<YesState, Result>) => YesOut;
  readonly no: (branch: import("./checks.ts").BranchBuilder<NoState, Result>) => NoOut;
}

export interface IfElseImplBranches<Result> {
  readonly yes: (branch: never) => BranchOutcome<Result, unknown>;
  readonly no: (branch: never) => BranchOutcome<Result, unknown>;
}

export interface ParallelOptions {
  readonly concurrency?: number;
}

export interface LoopSpec<State extends object, Acc, Result, BodyOut, As extends string> {
  readonly max: number;
  readonly init: (state: State) => Acc;
  readonly while: (acc: NoInfer<Acc>, state: State) => boolean;
  readonly body: (
    branch: import("./checks.ts").BranchBuilder<import("./checks.ts").LoopBodyState<State, NoInfer<Acc>>, Result>,
  ) => BodyOut;
  readonly next: (
    state: import("./checks.ts").LoopBodyState<State, NoInfer<Acc>> &
      import("./checks.ts").BranchAdded<NoInfer<BodyOut>>,
  ) => NoInfer<Acc>;
  readonly as?: As;
}

export interface ForEachSpec<State extends object, Item, Result, BodyOut, Out, As extends string> {
  readonly items: (state: State) => readonly Item[];
  readonly concurrency?: number;
  readonly body: (
    branch: import("./checks.ts").BranchBuilder<import("./checks.ts").ForEachBodyState<State, NoInfer<Item>>, Result>,
  ) => BodyOut;
  readonly collect: (
    state: import("./checks.ts").ForEachBodyState<State, NoInfer<Item>> &
      import("./checks.ts").BranchAdded<NoInfer<BodyOut>>,
  ) => Out;
  readonly as: As;
}

export interface TryHandler<State, CatchOut> {
  readonly when?: (error: unknown) => boolean;
  readonly catch: (error: unknown, state: State) => CatchOut | Promise<CatchOut>;
}

export interface RetryOptions {
  readonly attempts: number;
  readonly backoffMs?: number;
  readonly when?: (error: unknown) => boolean;
}

export interface LoopField<Acc> {
  readonly loop: Acc;
}

export interface ForEachItemFields<Item> {
  readonly item: Item;
  readonly index: number;
}

export type ScopedStepDelta<Part, As extends string | undefined> = As extends string
  ? { readonly [K in As]: AddsOf<Part> }
  : AddsOf<Part>;

export type ScopedRecord<K extends string, V> = {
  readonly [P in K]: V;
};
