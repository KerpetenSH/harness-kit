import type { FlowBuilder } from "../FlowBuilder.ts";
import type { WorkflowEnd } from "../WorkflowEnd.ts";
import type { FlowCondition, FlowSelector, ForEachItemFields, LoopField } from "./flow.ts";
import type { AddsOf, EndOf, KeysOf, NeedsOf } from "./workflow.ts";

/** Empty delta added by a step or branch without relying on `unknown`. */
export type EmptyAdded = Record<never, never>;

/** Keys that are optional on `Type`. */
export type OptionalKeys<Type, Key = keyof Type> = Key extends keyof Type
  ? Record<never, never> extends Pick<Type, Key>
    ? Key
    : never
  : never;

/** Keys required by `Needs` that do not exist on `State` at all. */
export type MissingKeys<Needs, State> = Exclude<keyof Needs, keyof State | OptionalKeys<Needs>>;

/** Keys required by `Needs` that are optional on `State`. */
export type UnsureKeys<Needs, State, Key = keyof Needs & keyof State> = Key extends keyof Needs & keyof State
  ? Record<never, never> extends Pick<State, Key>
    ? Record<never, never> extends Pick<Needs, Key>
      ? never
      : Key
    : never
  : never;

/** Keys present and required on both, whose types are incompatible. */
export type WrongKeys<Needs, State, Key = keyof Needs & keyof State> = Key extends keyof Needs & keyof State
  ? Pick<State, Key> extends Pick<Needs, Key>
    ? never
    : Key
  : never;

/** Converts a union of object types into an intersection; `never` maps to `EmptyAdded`. */
export type UnionToIntersection<U> = [U] extends [never]
  ? EmptyAdded
  : (U extends unknown ? (arg: U) => void : never) extends (arg: infer I) => void
    ? I
    : never;

/** Narrows specified keys of `State` to be non-nullable (`NonNullable<State[K]>`), removing optionality. */
export type DefinedKeys<State, Keys extends keyof State> = Omit<State, Keys> & {
  readonly [K in Keys]-?: NonNullable<State[K]>;
};

/** Narrows a single key of `State` to a specific literal branch value `Value`. */
export type NarrowField<State, Key extends keyof State, Value> = Omit<State, Key> & {
  readonly [K in Key]: Value;
};

/** State visible inside a `.loop()` iteration body. */
export type LoopBodyState<State, Acc> = Omit<State, "loop"> & LoopField<Acc>;

/** State visible inside a `.forEach()` iteration body. */
export type ForEachBodyState<State, Item> = Omit<State, "item" | "index"> & ForEachItemFields<Item>;

/** Fresh builder passed to branch callbacks with O(1) type-level indirection. */
export type BranchBuilder<BranchState extends object, Result> = FlowBuilder<
  object,
  BranchState,
  EmptyAdded,
  Result,
  never
>;

/** Applies an incremental `Delta` to both `State` and `Added` in one type instantiation. */
export type WithDelta<
  Input extends object,
  State extends object,
  Added extends object,
  Result,
  EndResults,
  Delta,
> = FlowBuilder<Input, State & Delta, Added & Delta, Result, EndResults>;

/** Helper to map branch builder callbacks in parallel/choose/match without type literals outside `types/`. */
export type BranchMap<Keys extends string, BranchParam, Result> = {
  readonly [K in Keys]: (branch: BranchParam) => Result;
};

/** Branch callback map for `FlowBuilder.loop` / `forEach` result typing helpers. */
export type LoopOutcomeField<As extends string, Acc> = {
  readonly [K in As]: import("./flow.ts").LoopOutcome<Acc>;
};

export type ForEachOutcomeField<As extends string, Out> = {
  readonly [K in As]: readonly Out[];
};

export type AnyBranchMap<Result> = Record<
  string,
  (branch: never) => import("./flow.ts").BranchOutcome<Result, unknown>
>;

/** Branch callback map indexed by string literal choices on a `State[Key]` discriminant. */
export type MatchBranchMap<State extends object, Key extends keyof State & string, Result> = {
  readonly [V in State[Key] & string]: (
    branch: BranchBuilder<NarrowField<State, Key, V>, Result>,
  ) => import("./flow.ts").BranchOutcome<Result, unknown>;
};

/** Unconditional parallel branch map from arbitrary string names to branch builders. */
export type ParallelBranchMap<State extends object, Result> = Record<
  string,
  (branch: BranchBuilder<State, Result>) => import("./flow.ts").BranchOutcome<Result, unknown>
>;

export type KeyUnion<Keys> = Keys extends readonly (infer K)[] ? K : Keys;

export type UnwrapWorkflowEnd<E> = E extends WorkflowEnd<infer R> ? R : never;

export type EndResultOf<Part> = UnwrapWorkflowEnd<EndOf<Part>>;

export type ScopedOrFlat<T, As extends string | undefined> = As extends string ? { readonly [K in As]: T } : T;

export type ParallelBranchResults<Branches extends Record<string, (branch: never) => unknown>> = {
  readonly [K in keyof Branches]: Branches[K] extends (branch: never) => infer Out ? Out : never;
};

export type ParallelBranchEndResults<Branches extends Record<string, (branch: never) => unknown>> = {
  readonly [K in keyof Branches]: Branches[K] extends (branch: never) => infer Out ? BranchEndResults<Out> : never;
}[keyof Branches];

export type MapBranchEndResults<Branches extends Record<string, (branch: never) => unknown>> = {
  readonly [K in keyof Branches]: Branches[K] extends (branch: never) => infer Out ? BranchEndResults<Out> : never;
}[keyof Branches];

export type MapBranchOutcomes<Branches extends Record<string, (branch: never) => unknown>> = {
  readonly [K in keyof Branches]: Branches[K] extends (branch: never) => infer Out ? Out : never;
}[keyof Branches];

/** Extracts the `Added` type from a `GoingBranch`. */
export type BranchAdded<B> = B extends { readonly _branchKind: "going"; readonly _added: () => infer Added }
  ? Added
  : never;

/** Extracts the `EndResults` union from any branch (`GoingBranch` or `EndedBranch`). */
export type BranchEndResults<B> = B extends { readonly _endResults: () => infer E } ? E : never;

/** True when every member in `Outcomes` is an `EndedBranch`. */
export type AllBranchesEnded<Outcomes> = [Extract<Outcomes, { readonly _branchKind: "going" }>] extends [never]
  ? true
  : false;

type UnsureInUnion<AddedUnion, AllKeys> = AddedUnion extends unknown
  ? AllKeys extends unknown
    ? AllKeys extends keyof AddedUnion
      ? Record<never, never> extends Pick<AddedUnion, AllKeys>
        ? AllKeys
        : never
      : AllKeys
    : never
  : never;

type ValueInUnion<AddedUnion, Key> = AddedUnion extends unknown
  ? Key extends keyof AddedUnion
    ? Required<Pick<AddedUnion, Key>>[Key]
    : never
  : never;

/**
 * Joins the `Added` objects of multiple going branches:
 * - Keys present and required in every going branch remain required (with the union of their value types).
 * - Keys missing or optional in at least one going branch become optional.
 */
export type JoinAdded<AddedUnion> = [AddedUnion] extends [never]
  ? EmptyAdded
  : [KeysOf<AddedUnion>] extends [never]
    ? EmptyAdded
    : JoinAddedImpl<AddedUnion, KeysOf<AddedUnion>, UnsureInUnion<AddedUnion, KeysOf<AddedUnion>>>;

type JoinAddedImpl<AddedUnion, AllKeys, Unsure> = {
  readonly [K in Exclude<AllKeys, Unsure> & PropertyKey]: ValueInUnion<AddedUnion, K>;
} & {
  readonly [K in Unsure & PropertyKey]?: ValueInUnion<AddedUnion, K>;
};

/** Extracts the `Added` type of a branch or falls back to `never` if `B` is ended. */
export type GoingBranchAdded<B> = B extends { readonly _branchKind: "going"; readonly _added: () => infer Added }
  ? Added
  : never;

/** Makes a branch's added fields optional while preserving `EmptyAdded` when `T` is `never`. */
export type OptionalDelta<T> = [T] extends [never] ? EmptyAdded : Partial<T>;

/** Computes the joined `Added` across a union of `BranchOutcome`s. */
export type JoinBranches<Outcomes> = JoinAdded<GoingBranchAdded<Outcomes>>;

type PairwiseCollision<
  BranchMapType,
  K1 extends keyof BranchMapType,
  K2 extends keyof BranchMapType,
> = K1 extends unknown
  ? K2 extends unknown
    ? K1 extends K2
      ? never
      : KeysOf<BranchAdded<BranchMapType[K1]>> & KeysOf<BranchAdded<BranchMapType[K2]>>
    : never
  : never;

export type ParallelCollisions<BranchMapType> = PairwiseCollision<
  BranchMapType,
  keyof BranchMapType,
  keyof BranchMapType
>;

/** Merges all `Added` types from a map of parallel branches. */
export type MergeParallelAdded<BranchMapType> = UnionToIntersection<BranchAdded<BranchMapType[keyof BranchMapType]>>;

/** Scopes each branch's `Added` type under its branch key. */
export type ScopedParallelAdded<BranchMapType> = {
  readonly [K in keyof BranchMapType]: BranchAdded<BranchMapType[K]>;
};

export interface FlowMissingFields<Part, Keys> {
  readonly flowStepMissingFields: readonly [Part, Keys];
}

export interface StepNeedsOnEveryPath<Part, Keys> {
  readonly stepNeedsOnEveryPath: readonly [Part, Keys];
}

export interface StepNeedsOtherType<Part, Keys> {
  readonly stepNeedsOtherType: readonly [Part, Keys];
}

export interface StepAddsDuplicateKeys<Part, Keys> {
  readonly stepAddsDuplicateKeys: readonly [Part, Keys];
}

export interface StepAlwaysEndsUseEnd<Part> {
  readonly stepAlwaysEndsUseEnd: Part;
}

export interface StepEndResultMismatch<Part, Expected> {
  readonly stepEndResultMismatch: readonly [Part, Expected];
}

export interface EndStepDoesNotAlwaysEnd<Part> {
  readonly endStepDoesNotAlwaysEnd: Part;
}

export interface DeriveAddsDuplicateKeys<Keys> {
  readonly deriveAddsDuplicateKeys: Keys;
}

export interface KeyAlreadyInState<Key> {
  readonly keyAlreadyInState: Key;
}

export interface ConditionMissingFields<Name, Keys> {
  readonly conditionMissingFields: readonly [Name, Keys];
}

export interface ConditionNeedsOnEveryPath<Name, Keys> {
  readonly conditionNeedsOnEveryPath: readonly [Name, Keys];
}

export interface ConditionNeedsOtherType<Name, Keys> {
  readonly conditionNeedsOtherType: readonly [Name, Keys];
}

export interface SelectorNeedsLiteralUnion<Name> {
  readonly selectorNeedsLiteralUnion: Name;
}

export interface MatchNeedsLiteralUnion<Key> {
  readonly matchNeedsLiteralUnion: Key;
}

export interface ParallelBranchesCollide<Keys> {
  readonly parallelBranchesCollide: Keys;
}

export interface ParallelAddsDuplicateKeys<Keys> {
  readonly parallelAddsDuplicateKeys: Keys;
}

export interface ParallelBranchCannotEnd<Branch> {
  readonly parallelBranchCannotEnd: Branch;
}

export interface FragmentMissingFields<Name, Keys> {
  readonly fragmentMissingFields: readonly [Name, Keys];
}

export interface FragmentNeedsOnEveryPath<Name, Keys> {
  readonly fragmentNeedsOnEveryPath: readonly [Name, Keys];
}

export interface FragmentNeedsOtherType<Name, Keys> {
  readonly fragmentNeedsOtherType: readonly [Name, Keys];
}

export interface FragmentAddsDuplicateKeys<Name, Keys> {
  readonly fragmentAddsDuplicateKeys: readonly [Name, Keys];
}

export interface FragmentEndResultMismatch<Name, Expected> {
  readonly fragmentEndResultMismatch: readonly [Name, Expected];
}

export interface ExtraBranchError<Extra> {
  readonly unexpectedBranch: Extra;
}

export interface FlowInputMismatch<Actual, Expected> {
  readonly flowInputMismatch: readonly [Actual, Expected];
}

export interface FlowResultMismatch<Actual, Expected> {
  readonly flowResultMismatch: readonly [Actual, Expected];
}

/** Validates a step added directly to the flow without input/as adaptation. */
export type CheckStep<Part, State, Result> = [AddsOf<Part>] extends [never]
  ? StepAlwaysEndsUseEnd<Part>
  : [State] extends [NeedsOf<Part>]
    ? [KeysOf<State> & KeysOf<AddsOf<Part>>] extends [never]
      ? [EndOf<Part>] extends [WorkflowEnd<Result>]
        ? unknown
        : StepEndResultMismatch<Part, Result>
      : StepAddsDuplicateKeys<Part, KeysOf<State> & KeysOf<AddsOf<Part>>>
    : [MissingKeys<NeedsOf<Part>, State>] extends [never]
      ? [UnsureKeys<NeedsOf<Part>, State>] extends [never]
        ? StepNeedsOtherType<Part, WrongKeys<NeedsOf<Part>, State>>
        : StepNeedsOnEveryPath<Part, UnsureKeys<NeedsOf<Part>, State>>
      : FlowMissingFields<Part, MissingKeys<NeedsOf<Part>, State>>;

/** Validates a step's input and end compatibility without rejecting flat key collisions (used with `{ as }`). */
export type CheckStepInput<Part, State, Result> = [AddsOf<Part>] extends [never]
  ? StepAlwaysEndsUseEnd<Part>
  : [State] extends [NeedsOf<Part>]
    ? [EndOf<Part>] extends [WorkflowEnd<Result>]
      ? unknown
      : StepEndResultMismatch<Part, Result>
    : [MissingKeys<NeedsOf<Part>, State>] extends [never]
      ? [UnsureKeys<NeedsOf<Part>, State>] extends [never]
        ? StepNeedsOtherType<Part, WrongKeys<NeedsOf<Part>, State>>
        : StepNeedsOnEveryPath<Part, UnsureKeys<NeedsOf<Part>, State>>
      : FlowMissingFields<Part, MissingKeys<NeedsOf<Part>, State>>;

/** Validates an adapted step with optional `input` mapping and/or `as` scoping. */
export type CheckAdaptedStep<Part, As extends string | undefined, State, Result> = [AddsOf<Part>] extends [never]
  ? StepAlwaysEndsUseEnd<Part>
  : As extends string
    ? As extends keyof State
      ? KeyAlreadyInState<As>
      : [EndOf<Part>] extends [WorkflowEnd<Result>]
        ? unknown
        : StepEndResultMismatch<Part, Result>
    : [KeysOf<State> & KeysOf<AddsOf<Part>>] extends [never]
      ? [EndOf<Part>] extends [WorkflowEnd<Result>]
        ? unknown
        : StepEndResultMismatch<Part, Result>
      : StepAddsDuplicateKeys<Part, KeysOf<State> & KeysOf<AddsOf<Part>>>;

/** Validates a step passed to `.end(Step)`. */
export type CheckEndStep<Part, State, Result> = [AddsOf<Part>] extends [never]
  ? [State] extends [NeedsOf<Part>]
    ? [EndOf<Part>] extends [WorkflowEnd<Result>]
      ? unknown
      : StepEndResultMismatch<Part, Result>
    : [MissingKeys<NeedsOf<Part>, State>] extends [never]
      ? [UnsureKeys<NeedsOf<Part>, State>] extends [never]
        ? StepNeedsOtherType<Part, WrongKeys<NeedsOf<Part>, State>>
        : StepNeedsOnEveryPath<Part, UnsureKeys<NeedsOf<Part>, State>>
      : FlowMissingFields<Part, MissingKeys<NeedsOf<Part>, State>>
  : EndStepDoesNotAlwaysEnd<Part>;

/** Validates a `FlowCondition` against the current `State`. */
export type ConditionName<Cond> = Cond extends { readonly name: infer Name extends string } ? Name : string;

export type ConditionNeeds<Cond> =
  Cond extends FlowCondition<string, infer Test>
    ? Test extends (state: infer Needs) => boolean
      ? Needs
      : never
    : never;

type TypeGuard<S, N extends S> = (state: S) => state is N;

export type ConditionNarrows<Cond> =
  Cond extends FlowCondition<string, infer Test>
    ? Test extends TypeGuard<infer _S, infer Narrowed>
      ? Narrowed
      : unknown
    : never;

export type CheckCondition<Cond, State> = [State] extends [ConditionNeeds<Cond>]
  ? unknown
  : [Exclude<keyof ConditionNeeds<Cond>, keyof State>] extends [never]
    ? [UnsureKeys<ConditionNeeds<Cond>, State>] extends [never]
      ? ConditionNeedsOtherType<ConditionName<Cond>, WrongKeys<ConditionNeeds<Cond>, State>>
      : ConditionNeedsOnEveryPath<ConditionName<Cond>, UnsureKeys<ConditionNeeds<Cond>, State>>
    : ConditionMissingFields<ConditionName<Cond>, Exclude<keyof ConditionNeeds<Cond>, keyof State>>;

/** Validates a `FlowSelector` against the current `State` and ensures its choice is a literal union. */
export type SelectorName<Sel> = Sel extends { readonly name: infer Name extends string } ? Name : string;

export type SelectorNeeds<Sel> =
  Sel extends FlowSelector<string, infer Pick> ? (Pick extends (state: infer Needs) => string ? Needs : never) : never;

export type ChoicesOfSelector<Sel> =
  Sel extends FlowSelector<string, infer Pick>
    ? Pick extends (state: never) => infer Choice
      ? Choice & string
      : never
    : never;

export type CheckSelector<Sel, State> =
  string extends ChoicesOfSelector<Sel>
    ? SelectorNeedsLiteralUnion<SelectorName<Sel>>
    : [State] extends [SelectorNeeds<Sel>]
      ? unknown
      : [Exclude<keyof SelectorNeeds<Sel>, keyof State>] extends [never]
        ? [UnsureKeys<SelectorNeeds<Sel>, State>] extends [never]
          ? ConditionNeedsOtherType<SelectorName<Sel>, WrongKeys<SelectorNeeds<Sel>, State>>
          : ConditionNeedsOnEveryPath<SelectorName<Sel>, UnsureKeys<SelectorNeeds<Sel>, State>>
        : ConditionMissingFields<SelectorName<Sel>, Exclude<keyof SelectorNeeds<Sel>, keyof State>>;

/** Ensures an inline `choose` or `match` branch object contains no keys outside `Allowed`. */
export type CheckExactChoices<Branches, Allowed extends string> = {
  readonly [Extra in Exclude<keyof Branches, Allowed>]: ExtraBranchError<Extra>;
};

type LiteralKeys<T> = {
  [K in keyof T]: string extends K ? never : K;
}[keyof T];

type EndedBranchKeys<BranchMapType> = {
  [K in LiteralKeys<BranchMapType>]: BranchMapType[K] extends { readonly _branchKind: "ended" } ? K : never;
}[LiteralKeys<BranchMapType>];

/** Validates flat parallel branches: no ended branches, no cross-branch collisions, no outer state collisions. */
export type CheckParallelFlat<BranchMapType, State> = [EndedBranchKeys<BranchMapType>] extends [never]
  ? [ParallelCollisions<BranchMapType>] extends [never]
    ? [KeysOf<State> & KeysOf<MergeParallelAdded<BranchMapType>>] extends [never]
      ? unknown
      : ParallelAddsDuplicateKeys<KeysOf<State> & KeysOf<MergeParallelAdded<BranchMapType>>>
    : ParallelBranchesCollide<ParallelCollisions<BranchMapType>>
  : ParallelBranchCannotEnd<EndedBranchKeys<BranchMapType>>;

/** Validates scoped parallel branches: no ended branches and no branch key already in `State`. */
export type CheckParallelScoped<BranchMapType, State> = [EndedBranchKeys<BranchMapType>] extends [never]
  ? [LiteralKeys<BranchMapType> & keyof State] extends [never]
    ? unknown
    : ParallelAddsDuplicateKeys<LiteralKeys<BranchMapType> & keyof State>
  : ParallelBranchCannotEnd<EndedBranchKeys<BranchMapType>>;

/** Validates a reusable fragment against outer `State` and `Result`. */
export type CheckFragment<
  Name extends string,
  FragAdded,
  FragEndResult,
  As extends string | undefined,
  State,
  Result,
> = As extends string
  ? As extends keyof State
    ? KeyAlreadyInState<As>
    : [FragEndResult] extends [Result]
      ? unknown
      : FragmentEndResultMismatch<Name, Result>
  : [KeysOf<State> & KeysOf<FragAdded>] extends [never]
    ? [FragEndResult] extends [Result]
      ? unknown
      : FragmentEndResultMismatch<Name, Result>
    : FragmentAddsDuplicateKeys<Name, KeysOf<State> & KeysOf<FragAdded>>;

/** Validates fragment input requirements against `State` without rejecting flat key collisions (used with `{ as }`). */
export type CheckFragmentInput<Name extends string, FragNeeds extends object, State> = [State] extends [FragNeeds]
  ? unknown
  : [MissingKeys<FragNeeds, State>] extends [never]
    ? [UnsureKeys<FragNeeds, State>] extends [never]
      ? FragmentNeedsOtherType<Name, WrongKeys<FragNeeds, State>>
      : FragmentNeedsOnEveryPath<Name, UnsureKeys<FragNeeds, State>>
    : FragmentMissingFields<Name, MissingKeys<FragNeeds, State>>;

/** Validates direct fragment invocation (no `input` mapping) against outer `State`. */
export type CheckFragmentDirect<
  Name extends string,
  FragNeeds extends object,
  FragAdded,
  FragEndResult,
  State,
  Result,
> = [State] extends [FragNeeds]
  ? CheckFragment<Name, FragAdded, FragEndResult, undefined, State, Result>
  : [MissingKeys<FragNeeds, State>] extends [never]
    ? [UnsureKeys<FragNeeds, State>] extends [never]
      ? FragmentNeedsOtherType<Name, WrongKeys<FragNeeds, State>>
      : FragmentNeedsOnEveryPath<Name, UnsureKeys<FragNeeds, State>>
    : FragmentMissingFields<Name, MissingKeys<FragNeeds, State>>;

/** Validates an inline `derive` output has no key collisions with `State`. */
export type CheckDerive<Out, State> = [KeysOf<State> & KeysOf<Out>] extends [never]
  ? unknown
  : DeriveAddsDuplicateKeys<KeysOf<State> & KeysOf<Out>>;

/** Validates a single `as` key does not already exist on `State`. */
export type CheckNewKey<As extends string, State> = As extends keyof State ? KeyAlreadyInState<As> : unknown;

/** Extractors for `FlowWorkflowBase` and `@Workflow({ flow })`. */
export type FlowInput<F> = F extends { readonly _input: () => infer I extends object } ? I : never;
export type FlowState<F> = F extends { readonly _state: () => infer S extends object } ? S : never;
export type FlowResult<F> = F extends { readonly _result: (r: infer R) => infer R } ? R : never;
export type FlowAdded<F> = F extends { readonly _added: () => infer A } ? A : EmptyAdded;

/** Checks at `@Workflow` decoration time that `F`'s input and result match the workflow class signature. */
export type CheckFlowMatchesWorkflow<F, Input, Result> = [FlowInput<F>] extends [Input]
  ? [Input] extends [FlowInput<F>]
    ? [FlowResult<F>] extends [Result]
      ? [Result] extends [FlowResult<F>]
        ? unknown
        : FlowResultMismatch<FlowResult<F>, Result>
      : FlowResultMismatch<FlowResult<F>, Result>
    : FlowInputMismatch<FlowInput<F>, Input>
  : FlowInputMismatch<FlowInput<F>, Input>;
