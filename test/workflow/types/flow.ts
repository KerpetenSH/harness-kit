import type { FinishedFlow, LoopOutcome } from "../../../src/index.ts";

export interface ChildFlowInput {
  readonly baseAmount: number;
}

export interface ChildFlowResult {
  readonly childTotal: number;
}

export type ChildFlowDef = FinishedFlow<
  ChildFlowInput,
  ChildFlowInput & QuotedOutput & { readonly subtotal: number; readonly tax: number },
  ChildFlowResult
>;

export interface BaseFlowInput {
  readonly kind: "vip" | "std" | "abort";
  readonly amount: number;
  readonly tag?: string;
}

export interface FlowSummaryResult {
  readonly summary: string;
}

export interface PriceInput {
  readonly amount: number;
}

export interface QuotedOutput {
  readonly quoted: number;
}

export interface VipBonusInput {
  readonly kind: "vip";
  readonly quoted: number;
}

export interface BonusOutput {
  readonly bonus: number;
}

export interface TagNoteInput {
  readonly tag: string;
}

export interface TaxInput {
  readonly subtotal: number;
}

export interface ItemInput {
  readonly item: number;
  readonly index: number;
}

export interface LoopIterInput {
  readonly loop: number;
}

export interface FragNeeds {
  readonly amount: number;
}

export interface FailingInput {
  readonly shouldFail: boolean;
}

export interface TryRetryInput {
  readonly failTimes: number;
  readonly fatal?: boolean;
}

export interface ParallelInput {
  readonly seed: number;
  readonly kind: "run" | "early";
}

export interface RescueInput {
  readonly explode: boolean;
}

export interface LoopForEachInput {
  readonly start: number;
  readonly items: readonly number[];
  readonly stopEarly?: boolean;
}

export interface LoopForEachResult {
  readonly loop: LoopOutcome<number>;
  readonly doubled: readonly number[];
}
