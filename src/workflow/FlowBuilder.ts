import { EndedFlow } from "./EndedFlow.ts";
import { FinishedFlow } from "./FinishedFlow.ts";
import type { StepContext } from "./StepContext.ts";
import type {
  AllBranchesEnded,
  AnyBranchMap,
  BranchBuilder,
  BranchEndResults,
  BranchMap,
  CheckAdaptedStep,
  CheckCondition,
  CheckDerive,
  CheckEndStep,
  CheckExactChoices,
  CheckFragment,
  CheckFragmentDirect,
  CheckFragmentInput,
  CheckNewKey,
  CheckParallelFlat,
  CheckParallelScoped,
  CheckSelector,
  CheckStep,
  CheckStepInput,
  ChoicesOfSelector,
  ConditionNarrows,
  DefinedKeys,
  EmptyAdded,
  EndResultOf,
  ForEachBodyState,
  ForEachOutcomeField,
  GoingBranchAdded,
  JoinAdded,
  JoinBranches,
  KeyUnion,
  LoopBodyState,
  LoopOutcomeField,
  MapBranchEndResults,
  MapBranchOutcomes,
  MatchBranchMap,
  MatchNeedsLiteralUnion,
  MergeParallelAdded,
  OptionalDelta,
  ParallelBranchEndResults,
  ParallelBranchMap,
  ParallelBranchResults,
  ScopedOrFlat,
  ScopedParallelAdded,
  SelectorNeedsLiteralUnion,
  WithDelta,
} from "./types/checks.ts";
import type {
  AnyRunnableFlow,
  BranchOutcome,
  EndedBranch,
  FlowCondition,
  FlowNode,
  FlowSelector,
  ForEachSpec,
  FragmentAsOptions,
  FragmentMappedOptions,
  FragmentTarget,
  GoingBranch,
  IfElseBranches,
  IfElseImplBranches,
  LoopSpec,
  ParallelOptions,
  RetryOptions,
  StepAsOptions,
  StepImplOptions,
  StepMappedOptions,
  TryHandler,
} from "./types/flow.ts";
import type { AddsOf, PartClass } from "./types/workflow.ts";
import { assertPositiveInt } from "./workflow-utils.ts";

/**
 * Immutable fluent builder for a typed workflow or reusable fragment. Every method appends an AST node and
 * returns a new `FlowBuilder` (or `EndedFlow`) carrying the exact updated state type.
 */
export class FlowBuilder<
  Input extends object,
  State extends object,
  Added extends object,
  Result = unknown,
  EndResults = never,
> implements GoingBranch<Added, Result, EndResults>, AnyRunnableFlow
{
  public readonly _branchKind = "going" as const;
  public readonly _input!: () => Input;
  public readonly _state!: () => State;
  public readonly _added!: () => Added;
  public readonly _result!: (result: Result) => Result;
  public readonly _endResults!: () => EndResults;
  public readonly nodes: readonly FlowNode[];
  public readonly fragmentName: string | undefined;

  public constructor(nodes: readonly FlowNode[], fragmentName?: string) {
    this.nodes = nodes;
    this.fragmentName = fragmentName;
  }

  private append<NextState extends object, NextAdded extends object, ExtraEnd = never>(
    node: FlowNode,
  ): FlowBuilder<Input, NextState, NextAdded, Result, EndResults | ExtraEnd> {
    return new FlowBuilder<Input, NextState, NextAdded, Result, EndResults | ExtraEnd>(
      [...this.nodes, node],
      this.fragmentName,
    );
  }

  private freshBranch<BranchState extends object>(): BranchBuilder<BranchState, Result> {
    return new FlowBuilder<object, BranchState, EmptyAdded, Result, never>([]);
  }

  /** Appends a step service or nested `@Workflow` class directly to the current state. */
  public step<Part extends PartClass>(
    part: Part & CheckStep<NoInfer<Part>, State, Result>,
  ): FlowBuilder<Input, State & AddsOf<Part>, Added & AddsOf<Part>, Result, EndResults | EndResultOf<Part>>;

  /** Appends an inline named step transformation whose returned fields join the state. */
  public step<Out extends object>(
    name: string,
    fn: (state: State, context: StepContext) => (Out | Promise<Out>) & CheckDerive<NoInfer<Out>, State>,
  ): FlowBuilder<Input, State & Out, Added & Out, Result, EndResults>;

  /** Appends a step service or nested `@Workflow` with explicit `input` mapping and optional `as` scoping. */
  public step<Part extends PartClass, const As extends string | undefined = undefined>(
    part: Part,
    options: StepMappedOptions<State, Part, As> & CheckAdaptedStep<NoInfer<Part>, NoInfer<As>, State, Result>,
  ): FlowBuilder<
    Input,
    State & ScopedOrFlat<AddsOf<Part>, As>,
    Added & ScopedOrFlat<AddsOf<Part>, As>,
    Result,
    EndResults | EndResultOf<Part>
  >;

  /** Appends a step service or nested `@Workflow` scoped under `options.as`. */
  public step<Part extends PartClass, const As extends string>(
    part: Part & CheckStepInput<NoInfer<Part>, State, Result>,
    options: StepAsOptions<As> & CheckAdaptedStep<NoInfer<Part>, NoInfer<As>, State, Result>,
  ): FlowBuilder<
    Input,
    State & ScopedOrFlat<AddsOf<Part>, As>,
    Added & ScopedOrFlat<AddsOf<Part>, As>,
    Result,
    EndResults | EndResultOf<Part>
  >;

  public step(
    partOrName: PartClass | string,
    optionsOrFn?: StepImplOptions | ((state: never, context: StepContext) => object | Promise<object>),
  ): AnyRunnableFlow {
    if (typeof partOrName === "string") {
      return this.append<object, object>({
        kind: "derive",
        name: partOrName,
        fn: optionsOrFn as (state: object, context: StepContext) => unknown,
      });
    }

    const options = optionsOrFn as StepImplOptions | undefined;

    const node: FlowNode = {
      kind: "step",
      part: partOrName,
      ...(options?.input === undefined ? {} : { inputMap: options.input as (state: object) => object }),
      ...(options?.as === undefined ? {} : { asKey: options.as }),
    };

    return this.append<object, object>(node);
  }

  /** Appends a pure/async inline state transformation whose returned fields join the state. */
  public derive<Out extends object>(
    name: string,
    fn: (state: State, context: StepContext) => (Out | Promise<Out>) & CheckDerive<NoInfer<Out>, State>,
  ): FlowBuilder<Input, State & Out, Added & Out, Result, EndResults> {
    return this.append<State & Out, Added & Out>({
      kind: "derive",
      name,
      fn: fn as (state: object, context: StepContext) => unknown,
    });
  }

  /** Conditionally runs a sub-branch using a type-guard predicate that narrows the branch state. */
  public when<Narrowed extends State, Branch extends BranchOutcome<Result, unknown>>(
    name: string,
    predicate: (state: State) => state is Narrowed,
    build: (branch: BranchBuilder<Narrowed, Result>) => Branch,
  ): WithDelta<
    Input,
    State,
    Added,
    Result,
    EndResults | BranchEndResults<Branch>,
    OptionalDelta<GoingBranchAdded<Branch>>
  >;

  /** Conditionally runs a sub-branch when `predicate` returns true; added fields become optional afterward. */
  public when<Branch extends BranchOutcome<Result, unknown>>(
    name: string,
    predicate: (state: State) => boolean,
    build: (branch: BranchBuilder<State, Result>) => Branch,
  ): WithDelta<
    Input,
    State,
    Added,
    Result,
    EndResults | BranchEndResults<Branch>,
    OptionalDelta<GoingBranchAdded<Branch>>
  >;

  /** Conditionally runs a sub-branch using a reusable `FlowCondition` object. */
  public when<Cond extends FlowCondition, Branch extends BranchOutcome<Result, unknown>>(
    cond: Cond & CheckCondition<NoInfer<Cond>, State>,
    build: (branch: BranchBuilder<State & ConditionNarrows<Cond>, Result>) => Branch,
  ): WithDelta<
    Input,
    State,
    Added,
    Result,
    EndResults | BranchEndResults<Branch>,
    OptionalDelta<GoingBranchAdded<Branch>>
  >;

  public when(
    nameOrCond: string | FlowCondition,
    predicateOrBuild: ((state: never) => boolean) | ((branch: never) => BranchOutcome<Result, unknown>),
    maybeBuild?: (branch: never) => BranchOutcome<Result, unknown>,
  ): AnyRunnableFlow {
    const label = typeof nameOrCond === "string" ? nameOrCond : nameOrCond.name;

    const predicate =
      typeof nameOrCond === "string"
        ? (predicateOrBuild as (state: object) => boolean)
        : (nameOrCond.test as (state: object) => boolean);

    const build =
      typeof nameOrCond === "string"
        ? (maybeBuild as (branch: BranchBuilder<object, Result>) => BranchOutcome<Result, unknown>)
        : (predicateOrBuild as (branch: BranchBuilder<object, Result>) => BranchOutcome<Result, unknown>);

    const branch = build(this.freshBranch<object>());

    return this.append<object, object>({ kind: "when", label, predicate, steps: branch.nodes });
  }

  /** Runs a sub-branch only when the specified key(s) are defined (`!== undefined`), narrowing them inside. */
  public whenHas<
    const Keys extends (keyof State & string) | readonly (keyof State & string)[],
    Branch extends BranchOutcome<Result, unknown>,
  >(
    keys: Keys,
    build: (branch: BranchBuilder<DefinedKeys<State, KeyUnion<Keys> & keyof State>, Result>) => Branch,
  ): WithDelta<
    Input,
    State,
    Added,
    Result,
    EndResults | BranchEndResults<Branch>,
    OptionalDelta<GoingBranchAdded<Branch>>
  > {
    const keyList = Array.isArray(keys) ? (keys as readonly string[]) : [keys as string];
    const label = `has ${keyList.join(" & ")}`;

    const predicate = (state: object): boolean => {
      const record = state as Record<string, unknown>;

      return keyList.every((key) => record[key] !== undefined);
    };

    const branch = build(this.freshBranch<DefinedKeys<State, KeyUnion<Keys> & keyof State>>());

    return this.append<
      State & OptionalDelta<GoingBranchAdded<Branch>>,
      Added & OptionalDelta<GoingBranchAdded<Branch>>,
      BranchEndResults<Branch>
    >({ kind: "when", label, predicate, steps: branch.nodes });
  }

  /** Branches between two mutually exclusive paths and joins their outputs (or ends if both end). */
  public ifElse<ThenBranch extends BranchOutcome<Result, unknown>, ElseBranch extends BranchOutcome<Result, unknown>>(
    name: string,
    predicate: (state: State) => boolean,
    branches: IfElseBranches<State, State, Result, ThenBranch, ElseBranch>,
  ): AllBranchesEnded<ThenBranch | ElseBranch> extends true
    ? EndedFlow<Input, Result, EndResults | BranchEndResults<ThenBranch | ElseBranch>>
    : WithDelta<
        Input,
        State,
        Added,
        Result,
        EndResults | BranchEndResults<ThenBranch | ElseBranch>,
        JoinBranches<ThenBranch | ElseBranch>
      >;

  public ifElse<
    Narrowed extends State,
    ThenBranch extends BranchOutcome<Result, unknown>,
    ElseBranch extends BranchOutcome<Result, unknown>,
  >(
    name: string,
    predicate: (state: State) => state is Narrowed,
    branches: IfElseBranches<Narrowed, Exclude<State, Narrowed>, Result, ThenBranch, ElseBranch>,
  ): AllBranchesEnded<ThenBranch | ElseBranch> extends true
    ? EndedFlow<Input, Result, EndResults | BranchEndResults<ThenBranch | ElseBranch>>
    : WithDelta<
        Input,
        State,
        Added,
        Result,
        EndResults | BranchEndResults<ThenBranch | ElseBranch>,
        JoinBranches<ThenBranch | ElseBranch>
      >;

  public ifElse(
    name: string,
    predicate: (state: never) => boolean,
    branches: IfElseImplBranches<Result>,
  ): AnyRunnableFlow {
    const yesBuild = branches.yes as (b: BranchBuilder<object, Result>) => BranchOutcome<Result, unknown>;
    const noBuild = branches.no as (b: BranchBuilder<object, Result>) => BranchOutcome<Result, unknown>;
    const thenBranch = yesBuild(this.freshBranch<object>());
    const elseBranch = noBuild(this.freshBranch<object>());

    const node: FlowNode = {
      kind: "if-else",
      label: name,
      predicate: predicate as (state: object) => boolean,
      thenSteps: thenBranch.nodes,
      elseSteps: elseBranch.nodes,
    };

    if (thenBranch._branchKind === "ended" && elseBranch._branchKind === "ended") {
      return new EndedFlow<Input, Result, unknown>([...this.nodes, node], this.fragmentName);
    }

    return this.append<object, object>(node);
  }

  /** Branches on whether `key` is defined (`!== undefined`), narrowing `key` inside `yes`. */
  public ifHas<
    const Key extends keyof State & string,
    ThenBranch extends BranchOutcome<Result, unknown>,
    ElseBranch extends BranchOutcome<Result, unknown>,
  >(
    key: Key,
    branches: IfElseBranches<DefinedKeys<State, Key>, State, Result, ThenBranch, ElseBranch>,
  ): AllBranchesEnded<ThenBranch | ElseBranch> extends true
    ? EndedFlow<Input, Result, EndResults | BranchEndResults<ThenBranch | ElseBranch>>
    : WithDelta<
        Input,
        State,
        Added,
        Result,
        EndResults | BranchEndResults<ThenBranch | ElseBranch>,
        JoinBranches<ThenBranch | ElseBranch>
      >;

  public ifHas(key: string, branches: IfElseImplBranches<Result>): AnyRunnableFlow {
    const yesBuild = branches.yes as (b: BranchBuilder<object, Result>) => BranchOutcome<Result, unknown>;
    const noBuild = branches.no as (b: BranchBuilder<object, Result>) => BranchOutcome<Result, unknown>;
    const thenBranch = yesBuild(this.freshBranch<object>());
    const elseBranch = noBuild(this.freshBranch<object>());

    const node: FlowNode = {
      kind: "if-else",
      label: `has ${key}`,
      predicate: (state: object) => (state as Record<string, unknown>)[key] !== undefined,
      thenSteps: thenBranch.nodes,
      elseSteps: elseBranch.nodes,
    };

    if (thenBranch._branchKind === "ended" && elseBranch._branchKind === "ended") {
      return new EndedFlow<Input, Result, unknown>([...this.nodes, node], this.fragmentName);
    }

    return this.append<object, object>(node);
  }

  /** Exhaustively dispatches on a literal-union state field `key`, narrowing `State[Key]` in every branch. */
  public match<const Key extends keyof State & string, Branches extends MatchBranchMap<State, Key, Result>>(
    key: Key & (string extends State[Key] ? MatchNeedsLiteralUnion<Key> : unknown),
    branches: Branches & CheckExactChoices<NoInfer<Branches>, State[Key] & string>,
  ): AllBranchesEnded<MapBranchOutcomes<Branches>> extends true
    ? EndedFlow<Input, Result, EndResults | MapBranchEndResults<Branches>>
    : WithDelta<
        Input,
        State,
        Added,
        Result,
        EndResults | MapBranchEndResults<Branches>,
        JoinBranches<MapBranchOutcomes<Branches>>
      >;

  public match(key: string, branches: AnyBranchMap<Result>): AnyRunnableFlow {
    const builtBranches: Record<string, readonly FlowNode[]> = {};
    let allEnded = true;

    for (const [choice, build] of Object.entries(branches)) {
      const fn = build as (b: BranchBuilder<object, Result>) => BranchOutcome<Result, unknown>;
      const built = fn(this.freshBranch<object>());

      if (built._branchKind !== "ended") allEnded = false;

      builtBranches[choice] = built.nodes;
    }

    const node: FlowNode = {
      kind: "choose",
      label: key,
      pick: (state: object) => String((state as Record<string, unknown>)[key]),
      branches: builtBranches,
    };

    if (allEnded) return new EndedFlow<Input, Result, unknown>([...this.nodes, node], this.fragmentName);

    return this.append<object, object>(node);
  }

  /** Exhaustively dispatches on a reusable `FlowSelector` or inline selector function. */
  public choose<
    Sel extends FlowSelector,
    Branches extends BranchMap<ChoicesOfSelector<Sel>, BranchBuilder<State, Result>, BranchOutcome<Result, unknown>>,
  >(
    selectorObj: Sel & CheckSelector<NoInfer<Sel>, State>,
    branches: Branches & CheckExactChoices<NoInfer<Branches>, ChoicesOfSelector<NoInfer<Sel>>>,
  ): AllBranchesEnded<MapBranchOutcomes<Branches>> extends true
    ? EndedFlow<Input, Result, EndResults | MapBranchEndResults<Branches>>
    : WithDelta<
        Input,
        State,
        Added,
        Result,
        EndResults | MapBranchEndResults<Branches>,
        JoinBranches<MapBranchOutcomes<Branches>>
      >;

  public choose<
    const Choice extends string,
    Branches extends BranchMap<NoInfer<Choice>, BranchBuilder<State, Result>, BranchOutcome<Result, unknown>>,
  >(
    name: string,
    pick: (state: State) => Choice & (string extends Choice ? SelectorNeedsLiteralUnion<typeof name> : unknown),
    branches: Branches & CheckExactChoices<NoInfer<Branches>, NoInfer<Choice>>,
  ): AllBranchesEnded<MapBranchOutcomes<Branches>> extends true
    ? EndedFlow<Input, Result, EndResults | MapBranchEndResults<Branches>>
    : WithDelta<
        Input,
        State,
        Added,
        Result,
        EndResults | MapBranchEndResults<Branches>,
        JoinBranches<MapBranchOutcomes<Branches>>
      >;

  public choose(
    nameOrSelector: string | FlowSelector,
    pickOrBranches: ((state: never) => string) | AnyBranchMap<Result>,
    maybeBranches?: AnyBranchMap<Result>,
  ): AnyRunnableFlow {
    const label = typeof nameOrSelector === "string" ? nameOrSelector : nameOrSelector.name;

    const pick =
      typeof nameOrSelector === "string"
        ? (pickOrBranches as (state: object) => string)
        : (nameOrSelector.pick as (state: object) => string);

    const branches =
      typeof nameOrSelector === "string"
        ? (maybeBranches as Record<string, (b: BranchBuilder<object, Result>) => BranchOutcome<Result, unknown>>)
        : (pickOrBranches as Record<string, (b: BranchBuilder<object, Result>) => BranchOutcome<Result, unknown>>);

    const builtBranches: Record<string, readonly FlowNode[]> = {};
    let allEnded = true;

    for (const [choice, build] of Object.entries(branches)) {
      const built = build(this.freshBranch<object>());

      if (built._branchKind !== "ended") allEnded = false;

      builtBranches[choice] = built.nodes;
    }

    const node: FlowNode = { kind: "choose", label, pick, branches: builtBranches };

    if (allEnded) return new EndedFlow<Input, Result, unknown>([...this.nodes, node], this.fragmentName);

    return this.append<object, object>(node);
  }

  /** Ends the workflow on this path using a terminal `@FlowStep` that always returns `this.end(result)`. */
  public end<Part extends PartClass>(
    part: Part & CheckEndStep<NoInfer<Part>, State, Result>,
  ): EndedFlow<Input, Result, EndResults | EndResultOf<Part>>;

  /** Ends the workflow on this path using a named inline result builder. */
  public end<R extends Result>(
    name: string,
    fn: (state: State) => R | Promise<R>,
  ): EndedFlow<Input, Result, EndResults | R>;

  public end(partOrName: PartClass | string, fn?: (state: never) => unknown | Promise<unknown>): AnyRunnableFlow {
    const node: FlowNode =
      typeof partOrName === "string"
        ? { kind: "end", label: partOrName, ...(fn === undefined ? {} : { fn: fn as (state: object) => unknown }) }
        : { kind: "end", label: partOrName.name, part: partOrName };

    return new EndedFlow<Input, Result, unknown>([...this.nodes, node], this.fragmentName);
  }

  /** Ends the workflow early when `predicate` holds, leaving the outer state unchanged when it does not. */
  public endWhen<Part extends PartClass>(
    name: string,
    predicate: (state: State) => boolean,
    part: Part & CheckEndStep<NoInfer<Part>, State, Result>,
  ): FlowBuilder<Input, State, Added, Result, EndResults | EndResultOf<Part>>;

  public endWhen<R extends Result>(
    name: string,
    predicate: (state: State) => boolean,
    fn: (state: State) => R | Promise<R>,
  ): FlowBuilder<Input, State, Added, Result, EndResults | R>;

  public endWhen<Cond extends FlowCondition, Part extends PartClass>(
    cond: Cond & CheckCondition<NoInfer<Cond>, State>,
    part: Part & CheckEndStep<NoInfer<Part>, State & ConditionNarrows<Cond>, Result>,
  ): FlowBuilder<Input, State, Added, Result, EndResults | EndResultOf<Part>>;

  public endWhen<Cond extends FlowCondition, R extends Result>(
    cond: Cond & CheckCondition<NoInfer<Cond>, State>,
    fn: (state: State & ConditionNarrows<Cond>) => R | Promise<R>,
  ): FlowBuilder<Input, State, Added, Result, EndResults | R>;

  public endWhen(
    nameOrCond: string | FlowCondition,
    predicateOrTarget: ((state: never) => boolean) | PartClass | ((state: never) => unknown),
    maybeTarget?: PartClass | ((state: never) => unknown),
  ): AnyRunnableFlow {
    const label = typeof nameOrCond === "string" ? nameOrCond : nameOrCond.name;

    const predicate =
      typeof nameOrCond === "string"
        ? (predicateOrTarget as (state: object) => boolean)
        : (nameOrCond.test as (state: object) => boolean);

    const target = typeof nameOrCond === "string" ? maybeTarget : predicateOrTarget;

    const endNode: FlowNode =
      typeof target === "function" && target.prototype !== undefined
        ? { kind: "end", label: target.name, part: target as PartClass }
        : { kind: "end", label, fn: target as (state: object) => unknown };

    return this.append<State, Added>({ kind: "when", label, predicate, steps: [endNode] });
  }

  /** Ends the workflow early when `key` is defined (`!== undefined`), narrowing `key` for the terminal target. */
  public endWhenHas<const Key extends keyof State & string, Part extends PartClass>(
    key: Key,
    part: Part & CheckEndStep<NoInfer<Part>, DefinedKeys<State, Key>, Result>,
  ): FlowBuilder<Input, State, Added, Result, EndResults | EndResultOf<Part>>;

  public endWhenHas<const Key extends keyof State & string, R extends Result>(
    key: Key,
    fn: (state: DefinedKeys<State, Key>) => R | Promise<R>,
  ): FlowBuilder<Input, State, Added, Result, EndResults | R>;

  public endWhenHas(key: string, target: PartClass | ((state: never) => unknown)): AnyRunnableFlow {
    const label = `has ${key}`;
    const predicate = (state: object): boolean => (state as Record<string, unknown>)[key] !== undefined;

    const endNode: FlowNode =
      typeof target === "function" && target.prototype !== undefined
        ? { kind: "end", label: target.name, part: target as PartClass }
        : { kind: "end", label, fn: target as (state: object) => unknown };

    return this.append<State, Added>({ kind: "when", label, predicate, steps: [endNode] });
  }

  /** Runs independent branches concurrently and flat-merges their added fields (rejecting any key collision). */
  public parallel<Branches extends ParallelBranchMap<State, Result>>(
    name: string,
    branches: Branches & CheckParallelFlat<ParallelBranchResults<NoInfer<Branches>>, State>,
    options?: ParallelOptions,
  ): WithDelta<
    Input,
    State,
    Added,
    Result,
    EndResults | ParallelBranchEndResults<Branches>,
    MergeParallelAdded<ParallelBranchResults<Branches>>
  > {
    if (options?.concurrency !== undefined) assertPositiveInt(options.concurrency, `parallel(${name}) concurrency`);

    const builtBranches: Record<string, readonly FlowNode[]> = {};

    for (const [key, build] of Object.entries(branches)) {
      builtBranches[key] = build(this.freshBranch<State>()).nodes;
    }

    return this.append<
      State & MergeParallelAdded<ParallelBranchResults<Branches>>,
      Added & MergeParallelAdded<ParallelBranchResults<Branches>>,
      ParallelBranchEndResults<Branches>
    >({
      kind: "parallel",
      label: name,
      scoped: false,
      ...(options?.concurrency === undefined ? {} : { concurrency: options.concurrency }),
      branches: builtBranches,
    });
  }

  /** Runs branches concurrently and stores each branch's added fields under its branch key. */
  public parallelScoped<Branches extends ParallelBranchMap<State, Result>>(
    name: string,
    branches: Branches & CheckParallelScoped<ParallelBranchResults<NoInfer<Branches>>, State>,
    options?: ParallelOptions,
  ): WithDelta<
    Input,
    State,
    Added,
    Result,
    EndResults | ParallelBranchEndResults<Branches>,
    ScopedParallelAdded<ParallelBranchResults<Branches>>
  > {
    if (options?.concurrency !== undefined) {
      assertPositiveInt(options.concurrency, `parallelScoped(${name}) concurrency`);
    }

    const builtBranches: Record<string, readonly FlowNode[]> = {};

    for (const [key, build] of Object.entries(branches)) {
      builtBranches[key] = build(this.freshBranch<State>()).nodes;
    }

    return this.append<
      State & ScopedParallelAdded<ParallelBranchResults<Branches>>,
      Added & ScopedParallelAdded<ParallelBranchResults<Branches>>,
      ParallelBranchEndResults<Branches>
    >({
      kind: "parallel",
      label: name,
      scoped: true,
      ...(options?.concurrency === undefined ? {} : { concurrency: options.concurrency }),
      branches: builtBranches,
    });
  }

  /** Runs a bounded iterative fold loop, isolating per-iteration state and saving `LoopOutcome<Acc>`. */
  public loop<Acc, Body extends GoingBranch<unknown, Result, unknown>, const As extends string = "loop">(
    name: string,
    spec: LoopSpec<State, Acc, Result, Body, As> & CheckNewKey<NoInfer<As>, State>,
  ): WithDelta<Input, State, Added, Result, EndResults | BranchEndResults<Body>, LoopOutcomeField<As, Acc>> {
    assertPositiveInt(spec.max, `loop(${name}) max`);

    const asKey = (spec.as ?? "loop") as As;
    const builtBody = spec.body(this.freshBranch<LoopBodyState<State, NoInfer<Acc>>>());

    return this.append<State & LoopOutcomeField<As, Acc>, Added & LoopOutcomeField<As, Acc>, BranchEndResults<Body>>({
      kind: "loop",
      label: name,
      max: spec.max,
      asKey,
      init: spec.init as (state: object) => unknown,
      whileFn: spec.while as (acc: unknown, state: object) => boolean,
      body: builtBody.nodes,
      next: spec.next as (state: object) => unknown,
    });
  }

  /** Fans out a sub-flow over each element of `items(state)` with optional concurrency and collects results. */
  public forEach<Item, Body extends GoingBranch<unknown, Result, unknown>, Out, const As extends string>(
    name: string,
    spec: ForEachSpec<State, Item, Result, Body, Out, As> & CheckNewKey<NoInfer<As>, State>,
  ): WithDelta<Input, State, Added, Result, EndResults | BranchEndResults<Body>, ForEachOutcomeField<As, Out>> {
    if (spec.concurrency !== undefined) assertPositiveInt(spec.concurrency, `forEach(${name}) concurrency`);

    const builtBody = spec.body(this.freshBranch<ForEachBodyState<State, NoInfer<Item>>>());

    return this.append<
      State & ForEachOutcomeField<As, Out>,
      Added & ForEachOutcomeField<As, Out>,
      BranchEndResults<Body>
    >({
      kind: "for-each",
      label: name,
      asKey: spec.as,
      ...(spec.concurrency === undefined ? {} : { concurrency: spec.concurrency }),
      items: spec.items as (state: object) => readonly unknown[],
      body: builtBody.nodes,
      collect: spec.collect as (state: object) => unknown,
    });
  }

  /** Guards a sub-flow with a typed fallback `catch` handler; joined fields stay typesafe afterward. */
  public try<Body extends BranchOutcome<Result, unknown>, CatchOut extends object = never>(
    name: string,
    build: (branch: BranchBuilder<State, Result>) => Body,
    handler: TryHandler<State, CatchOut>,
  ): WithDelta<
    Input,
    State,
    Added,
    Result,
    EndResults | BranchEndResults<Body>,
    JoinAdded<GoingBranchAdded<Body> | CatchOut>
  > {
    const builtBody = build(this.freshBranch<State>());

    return this.append<
      State & JoinAdded<GoingBranchAdded<Body> | CatchOut>,
      Added & JoinAdded<GoingBranchAdded<Body> | CatchOut>,
      BranchEndResults<Body>
    >({
      kind: "try",
      label: name,
      body: builtBody.nodes,
      ...(handler.when === undefined ? {} : { whenError: handler.when }),
      catchFn: handler.catch as (error: unknown, state: object) => object | Promise<object>,
    });
  }

  /** Retries a sub-flow up to `attempts` times on matching errors, preserving exact state typing. */
  public retry<Body extends BranchOutcome<Result, unknown>>(
    name: string,
    options: RetryOptions,
    build: (branch: BranchBuilder<State, Result>) => Body,
  ): Body extends EndedBranch<Result, unknown>
    ? EndedFlow<Input, Result, EndResults | BranchEndResults<Body>>
    : WithDelta<Input, State, Added, Result, EndResults | BranchEndResults<Body>, GoingBranchAdded<Body>>;

  public retry(
    name: string,
    options: RetryOptions,
    build: (branch: never) => BranchOutcome<Result, unknown>,
  ): AnyRunnableFlow {
    assertPositiveInt(options.attempts, `retry(${name}) attempts`);

    if (options.backoffMs !== undefined && options.backoffMs < 0) {
      throw new Error(`retry(${name}) backoffMs must not be negative, got ${options.backoffMs}`);
    }

    const fn = build as (b: BranchBuilder<object, Result>) => BranchOutcome<Result, unknown>;
    const builtBody = fn(this.freshBranch<object>());

    const node: FlowNode = {
      kind: "retry",
      label: name,
      attempts: options.attempts,
      ...(options.backoffMs === undefined ? {} : { backoffMs: options.backoffMs }),
      ...(options.when === undefined ? {} : { whenError: options.when }),
      body: builtBody.nodes,
    };

    if (builtBody._branchKind === "ended") {
      return new EndedFlow<Input, Result, unknown>([...this.nodes, node], this.fragmentName);
    }

    return this.append<object, object>(node);
  }

  /** Splices a reusable `fragment(...)` directly or with `{ input, as }` adaptation. */
  public use<FragNeeds extends object, FragState extends object, FragAdded extends object, FragResult, FragEnds>(
    frag: FlowBuilder<FragNeeds, FragState, FragAdded, FragResult, FragEnds> &
      CheckFragmentDirect<string, NoInfer<FragNeeds>, NoInfer<FragAdded>, NoInfer<FragEnds>, State, Result>,
  ): FlowBuilder<Input, State & FragAdded, Added & FragAdded, Result, EndResults | FragEnds>;

  public use<
    FragNeeds extends object,
    FragState extends object,
    FragAdded extends object,
    FragResult,
    FragEnds,
    const As extends string | undefined = undefined,
  >(
    frag: FlowBuilder<FragNeeds, FragState, FragAdded, FragResult, FragEnds>,
    options: FragmentMappedOptions<State, FragNeeds, As> &
      CheckFragment<string, NoInfer<FragAdded>, NoInfer<FragEnds>, NoInfer<As>, State, Result>,
  ): FlowBuilder<
    Input,
    State & ScopedOrFlat<FragAdded, As>,
    Added & ScopedOrFlat<FragAdded, As>,
    Result,
    EndResults | FragEnds
  >;

  public use<
    FragNeeds extends object,
    FragState extends object,
    FragAdded extends object,
    FragResult,
    FragEnds,
    const As extends string,
  >(
    frag: FlowBuilder<FragNeeds, FragState, FragAdded, FragResult, FragEnds> &
      CheckFragmentInput<string, NoInfer<FragNeeds>, State>,
    options: FragmentAsOptions<As> &
      CheckFragment<string, NoInfer<FragAdded>, NoInfer<FragEnds>, NoInfer<As>, State, Result>,
  ): FlowBuilder<
    Input,
    State & ScopedOrFlat<FragAdded, As>,
    Added & ScopedOrFlat<FragAdded, As>,
    Result,
    EndResults | FragEnds
  >;

  public use(frag: FragmentTarget, options?: StepImplOptions): AnyRunnableFlow {
    const node: FlowNode = {
      kind: "fragment",
      name: frag.fragmentName ?? "fragment",
      steps: frag.nodes,
      ...(options?.input === undefined ? {} : { inputMap: options.input as (state: object) => object }),
      ...(options?.as === undefined ? {} : { asKey: options.as }),
    };

    return this.append<object, object>(node);
  }

  /** Finalizes the workflow with a mapper from final `State` to `Result`. */
  public finish<R extends Result>(
    fn: (state: State) => R | Promise<R>,
  ): FinishedFlow<Input, State, unknown extends Result ? R | EndResults : Result> {
    return new FinishedFlow<Input, State, unknown extends Result ? R | EndResults : Result>(
      this.nodes,
      fn as (state: object) => unknown,
    );
  }
}
