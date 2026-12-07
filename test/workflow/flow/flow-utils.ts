import { condition, flow, fragment, selector } from "../../../src/index.ts";
import type {
  BaseFlowInput,
  FlowSummaryResult,
  FragNeeds,
  LoopForEachInput,
  LoopForEachResult,
  ParallelInput,
  PriceInput,
  RescueInput,
  TryRetryInput,
} from "../types/flow.ts";
import { AbortStep } from "./AbortStep.ts";
import { BrokenRunStep } from "./BrokenRunStep.ts";
import { ChildFlowWorkflow } from "./child/ChildFlowWorkflow.ts";
import { DoubleItemStep } from "./DoubleItemStep.ts";
import { ExplodeStep } from "./ExplodeStep.ts";
import { FlakyStep } from "./FlakyStep.ts";
import { LoopAddStep } from "./LoopAddStep.ts";
import { ParallelLeftStep } from "./ParallelLeftStep.ts";
import { ParallelRightStep } from "./ParallelRightStep.ts";
import { QuoteStep } from "./QuoteStep.ts";
import { TagNoteStep } from "./TagNoteStep.ts";
import { TaxStep } from "./TaxStep.ts";
import { VipBonusStep } from "./VipBonusStep.ts";

export function isAbortCondition() {
  return condition("abort", (state: BaseFlowInput) => state.kind === "abort");
}

export function pricingFragment() {
  return fragment<FragNeeds, FlowSummaryResult>("pricing")
    .step(QuoteStep)
    .derive("subtotal", (state) => ({ subtotal: state.quoted + 5 }))
    .step(TaxStep);
}

export function branchingFlow() {
  return flow<BaseFlowInput, FlowSummaryResult>()
    .endWhen(isAbortCondition(), AbortStep)
    .step(QuoteStep)
    .match("kind", {
      vip: (branch) => branch.step(VipBonusStep),
      std: (branch) => branch.derive("no-bonus", () => ({ bonus: 0 })),
      abort: (branch) => branch.end("unreachable-abort", () => ({ summary: "aborted" })),
    })
    .whenHas("tag", (branch) => branch.step(TagNoteStep))
    .step(TaxStep, {
      input: (state) => ({ subtotal: state.quoted + state.bonus }),
      as: "taxed",
    })
    .use(pricingFragment(), {
      input: (state) => ({ amount: state.amount }),
      as: "frag",
    })
    .finish((state) => ({
      summary: [state.kind, state.quoted, state.bonus, state.taxed.tax, state.frag.tax, state.tagNote ?? "none"].join(
        ":",
      ),
    }));
}

export function parallelSelector() {
  return selector("mode", (state: ParallelInput) => state.kind);
}

export function parallelFlow() {
  return flow<ParallelInput, string>()
    .choose(parallelSelector(), {
      early: (branch) => branch.end("early-out", (state) => `early:${state.seed}`),
      run: (branch) => branch,
    })
    .parallel("fan-flat", {
      first: (branch) => branch.step(ParallelLeftStep),
      second: (branch) => branch.step(ParallelRightStep),
    })
    .parallelScoped(
      "fan-scoped",
      {
        a: (branch) => branch.derive("a", (state) => ({ val: state.left * 2 })),
        b: (branch) => branch.derive("b", (state) => ({ val: state.right + 3 })),
      },
      { concurrency: 1 },
    )
    .finish((state) => `${state.left}:${state.right}:${state.hooks}:${state.a.val}:${state.b.val}`);
}

export function loopForEachFlow() {
  return flow<LoopForEachInput, LoopForEachResult>()
    .loop("accumulate", {
      max: 3,
      init: (state) => state.start,
      while: (acc) => acc < 25,
      body: (branch) => branch.step(LoopAddStep),
      next: (state) => state.nextAcc,
    })
    .forEach("double", {
      items: (state) => state.items,
      concurrency: 2,
      body: (branch) =>
        branch
          .when(
            "stop-early",
            (state) => state.stopEarly === true && state.item === 99,
            (inner) =>
              inner.end("stopped", () => ({ loop: { value: -1, iterations: 0, stoppedBy: "condition" }, doubled: [] })),
          )
          .step(DoubleItemStep),
      collect: (state) => state.value,
      as: "doubled",
    })
    .finish((state) => ({ loop: state.loop, doubled: state.doubled }));
}

export function tryRetryFlow() {
  return flow<TryRetryInput, string>()
    .try(
      "guarded-retry",
      (branch) =>
        branch.retry(
          "flaky-call",
          { attempts: 3, backoffMs: 0, when: (error) => !(error instanceof RangeError) },
          (inner) => inner.step(FlakyStep),
        ),
      {
        when: (error) =>
          error instanceof RangeError || (error instanceof Error && error.message.startsWith("transient-")),
        catch: (error) => ({ recovered: error instanceof Error ? error.message : String(error) }),
      },
    )
    .finish((state) => state.okValue ?? `caught:${state.recovered}`);
}

export function rescueFlow() {
  return flow<RescueInput, string>()
    .derive("amount", () => ({ amount: 21 }))
    .step(QuoteStep)
    .when(
      "should-explode",
      (state) => state.explode,
      (branch) => branch.step(ExplodeStep),
    )
    .finish((state) => `ok:${state.quoted}`);
}

export function brokenTryFlow() {
  return flow<object, string>()
    .try("swallow-attempt", (branch) => branch.step(BrokenRunStep), {
      catch: () => ({ recovered: "should-not-happen" }),
    })
    .finish((state) => state.recovered ?? "ok");
}

export function endedOnlyFlow() {
  return flow<{ readonly flag: boolean }, string>().ifElse("check", (state) => state.flag, {
    yes: (branch) => branch.end("yes", () => "YES"),
    no: (branch) => branch.end("no", () => "NO"),
  });
}

export function missingNestedFlow() {
  return flow<{ readonly runBranch: boolean }, string>()
    .when(
      "nested-branch",
      (state) => state.runBranch,
      (branch) => branch.step(QuoteStep, { input: () => ({ amount: 5 }) }),
    )
    .finish((state) => String(state.quoted ?? 0));
}

export function nestedParentFlow() {
  return flow<PriceInput, string>()
    .step(QuoteStep)
    .step(ChildFlowWorkflow, { input: (state) => ({ baseAmount: state.amount }), as: "base" })
    .derive("doubled", (state) => ({ twice: state.quoted }))
    .finish((state) => `${state.base.childTotal}:${state.twice}`);
}
