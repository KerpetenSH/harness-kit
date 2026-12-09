import { describe, expect, test } from "bun:test";
import { type Class, IocApplication } from "@asenajs/ioc";
import {
  FlowTree,
  KitNames,
  PermissionGroupSet,
  RunGuard,
  RunScope,
  WiringError,
  WorkflowRegistry,
} from "../../src/index.ts";
import { errorChain, quietLogger, typeErrors } from "../harness-kit-utils.ts";
import { AbortStep } from "./flow/AbortStep.ts";
import { BranchingWorkflow } from "./flow/BranchingWorkflow.ts";
import { BrokenRun } from "./flow/BrokenRun.ts";
import { BrokenRunStep } from "./flow/BrokenRunStep.ts";
import { BrokenTryWorkflow } from "./flow/BrokenTryWorkflow.ts";
import { CountingFlowWorkflow } from "./flow/CountingFlowWorkflow.ts";
import { ChildFlowWorkflow } from "./flow/child/ChildFlowWorkflow.ts";
import { DefinedFlowWorkflow } from "./flow/DefinedFlowWorkflow.ts";
import { DoubleItemStep } from "./flow/DoubleItemStep.ts";
import { EndedOnlyWorkflow } from "./flow/EndedOnlyWorkflow.ts";
import { ExplodeStep } from "./flow/ExplodeStep.ts";
import { FlakyStep } from "./flow/FlakyStep.ts";
import { FlowCounter } from "./flow/FlowCounter.ts";
import { FlowHookTracker } from "./flow/FlowHookTracker.ts";
import { GatedNote } from "./flow/GatedNote.ts";
import { LoopAddStep } from "./flow/LoopAddStep.ts";
import { LoopForEachWorkflow } from "./flow/LoopForEachWorkflow.ts";
import { MissingNestedWorkflow } from "./flow/MissingNestedWorkflow.ts";
import { NestedParentWorkflow } from "./flow/NestedParentWorkflow.ts";
import { ParallelLeftStep } from "./flow/ParallelLeftStep.ts";
import { ParallelRightStep } from "./flow/ParallelRightStep.ts";
import { ParallelWorkflow } from "./flow/ParallelWorkflow.ts";
import { QuoteStep } from "./flow/QuoteStep.ts";
import { RescueWorkflow } from "./flow/RescueWorkflow.ts";
import { TagNoteStep } from "./flow/TagNoteStep.ts";
import { TaxStep } from "./flow/TaxStep.ts";
import { TryRetryWorkflow } from "./flow/TryRetryWorkflow.ts";
import { VipBonusStep } from "./flow/VipBonusStep.ts";
import { OrderWorkflow } from "./OrderWorkflow.ts";

const COMPONENTS: readonly Class[] = [
  RunGuard,
  WorkflowRegistry,
  FlowCounter,
  GatedNote,
  FlowHookTracker,
  BrokenRun,
  AbortStep,
  QuoteStep,
  VipBonusStep,
  TagNoteStep,
  TaxStep,
  DoubleItemStep,
  LoopAddStep,
  ParallelLeftStep,
  ParallelRightStep,
  FlakyStep,
  ExplodeStep,
  BrokenRunStep,
  ChildFlowWorkflow,
  BranchingWorkflow,
  ParallelWorkflow,
  LoopForEachWorkflow,
  TryRetryWorkflow,
  RescueWorkflow,
  BrokenTryWorkflow,
  NestedParentWorkflow,
  EndedOnlyWorkflow,
  DefinedFlowWorkflow,
  CountingFlowWorkflow,
];

async function started(extra: readonly Class[] = []): Promise<IocApplication> {
  const app = await IocApplication.create({
    components: [...COMPONENTS, ...extra],
    instances: { [KitNames.PERMISSION_GROUPS]: new PermissionGroupSet({}) },
    logger: quietLogger(),
  });

  await app.start();

  return app;
}

async function failure(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }

  throw new Error("expected an error, but the action succeeded");
}

function probeFile(body: string): string {
  return [
    'import { Service } from "@asenajs/ioc";',
    "import {",
    "  FlowWorkflowBase,",
    "  type StepContext,",
    "  Workflow,",
    "  condition,",
    "  flow,",
    "  fragment,",
    "  selector,",
    '} from "../src/index.ts";',
    "",
    body,
  ].join("\n");
}

describe("flow-v2 container workflows", () => {
  test("runs endWhen, match, whenHas, derive, scoped steps, and reusable fragments", async () => {
    const app = await started();
    const workflow = await app.resolve(BranchingWorkflow);

    expect(await workflow.run({ kind: "abort", amount: 50 })).toEqual({ summary: "aborted" });
    expect(await workflow.run({ kind: "vip", amount: 0 })).toEqual({ summary: "zero-vip" });

    expect(await workflow.run({ kind: "vip", amount: 50, tag: "launch" })).toEqual({
      summary: "vip:100:25:13:11:gated:launch",
    });

    expect(await workflow.run({ kind: "std", amount: 50 })).toEqual({
      summary: "std:100:0:10:11:none",
    });
  });

  test("composes nested FlowWorkflowBase workflows under { input, as }", async () => {
    const app = await started();
    const workflow = await app.resolve(NestedParentWorkflow);

    expect(await workflow.run({ amount: 10 })).toBe("22:20");
  });

  test("supports all-ended EndedFlow workflows without a finish() mapper", async () => {
    const app = await started();
    const workflow = await app.resolve(EndedOnlyWorkflow);

    expect(await workflow.run({ flag: true })).toBe("YES");
    expect(await workflow.run({ flag: false })).toBe("NO");
  });

  test("executes a @Workflow defined via protected override define() and inline .step()", async () => {
    const app = await started();
    const workflow = await app.resolve(DefinedFlowWorkflow);

    expect(workflow.name).toBe("defined-flow");
    expect(await workflow.run({ kind: "std", amount: 7 })).toBe("std:14");
  });

  test("an inline step reads a @Use field of its own workflow, built anew in every run", async () => {
    const app = await started();
    const workflow = await app.resolve(CountingFlowWorkflow);

    expect(await workflow.run({ kind: "std", amount: 1 })).toBe("std:1");
    expect(await workflow.run({ kind: "vip", amount: 1 })).toBe("vip:1");
  });

  test("runs choose, parallel flat/scoped branches, and prepares @OnStart + @Use safely", async () => {
    const app = await started();
    const workflow = await app.resolve(ParallelWorkflow);

    expect(await workflow.run({ seed: 5, kind: "early" })).toBe("early:5");
    expect(await workflow.run({ seed: 5, kind: "run" })).toBe("6:50:1:12:53");
  });

  test("runs bounded loop, concurrent forEach, and short-circuits on WorkflowEnd inside forEach", async () => {
    const app = await started();
    const workflow = await app.resolve(LoopForEachWorkflow);

    expect(await workflow.run({ start: 10, items: [1, 2, 3] })).toEqual({
      loop: { value: 30, iterations: 2, stoppedBy: "condition" },
      doubled: [2, 4, 6],
    });

    expect(await workflow.run({ start: -10, items: [] })).toEqual({
      loop: { value: 20, iterations: 3, stoppedBy: "max" },
      doubled: [],
    });

    expect(await workflow.run({ start: 0, items: [1, 99, 3], stopEarly: true })).toEqual({
      loop: { value: -1, iterations: 0, stoppedBy: "condition" },
      doubled: [],
    });
  });

  test("supports retry and try/catch recovery while refusing to swallow run build failures", async () => {
    const app = await started();
    const retryWorkflow = await app.resolve(TryRetryWorkflow);
    const brokenWorkflow = await app.resolve(BrokenTryWorkflow);

    expect(await retryWorkflow.run({ failTimes: 2 })).toBe("ok-3");
    expect(await retryWorkflow.run({ failTimes: 5 })).toBe("caught:transient-3");
    expect(await retryWorkflow.run({ failTimes: 0, fatal: true })).toBe("caught:fatal-range");
    await expect(brokenWorkflow.run({})).rejects.toThrow("run-build-broken");
  });

  test("passes accumulated pre-failure state from branches to rescue()", async () => {
    const app = await started();
    const workflow = await app.resolve(RescueWorkflow);

    expect(await workflow.run({ explode: false })).toBe("ok:42");
    expect(await workflow.run({ explode: true })).toBe("rescued:boom:42:quoted=42");
  });

  test("reports exact nested place in WiringError when a branch step is missing from the container", async () => {
    const app = await IocApplication.create({
      components: [RunGuard, WorkflowRegistry, MissingNestedWorkflow],
      instances: { [KitNames.PERMISSION_GROUPS]: new PermissionGroupSet({}) },
      logger: quietLogger(),
    });

    const err = await failure(() => app.start());

    expect(errorChain(err)).toEqual([
      "@OnStart hook 'WorkflowRegistry.assemble()' failed",
      "the harness wiring is wrong:\n- workflow missing-nested lists QuoteStep, in when nested-branch, which is not registered in the container",
    ]);

    expect((err as Error).cause).toBeInstanceOf(WiringError);
  });

  test("rejects RunScope left active leakage across runs", () => {
    expect(RunScope.find()).toBeUndefined();
  });
});

describe("FlowTree introspection", () => {
  test("prints ASCII tree, generates Mermaid diagram, and lists nested step places", () => {
    const tree = new FlowTree(BranchingWorkflow);
    const places = tree.places();
    const printed = tree.print();
    const mermaid = tree.mermaid();

    expect(places).toEqual([
      { part: AbortStep, place: "in when abort, an end" },
      { part: QuoteStep, place: "" },
      { part: VipBonusStep, place: "in choose kind: vip" },
      { part: TagNoteStep, place: "in when has tag" },
      { part: TaxStep, place: "" },
      { part: QuoteStep, place: "in fragment pricing" },
      { part: TaxStep, place: "in fragment pricing" },
    ]);

    expect(printed).toContain("branching-order");
    expect(printed).toContain("choose kind");
    expect(printed).toContain("when has tag");
    expect(printed).toContain("use pricing (as frag)");
    expect(printed).toContain("└─ finish");

    expect(mermaid).toContain("flowchart TD");
    expect(mermaid).toContain("branching-order");
    expect(mermaid).toContain("use: pricing as frag");
  });

  test("renders ASCII tree and Mermaid diagram for legacy @Workflow({ steps }) classes too", () => {
    const legacy = new FlowTree(OrderWorkflow);

    expect(legacy.print()).toContain("order");
    expect(legacy.print()).toContain("items");
    expect(legacy.print()).toContain("total");
    expect(legacy.mermaid()).toContain("flowchart TD");

    const ended = new FlowTree(EndedOnlyWorkflow);

    expect(ended.print()).toContain("ended-only");
    expect(ended.print()).not.toContain("└─ finish");
    expect(new FlowTree(ParallelWorkflow).mermaid()).toContain("parallelScoped: fan-scoped");
  });
});

describe("flow-v2 compile-time checks", () => {
  test("refuses invalid flows, unnarrowed optionals, collisions, inexhaustive match, and mismatches", async () => {
    const errors = await typeErrors({
      "probe-missing.ts": probeFile(`
        @Service()
        class StepA {
          public execute(state: { readonly x: number }) { return { y: state.x + 1 }; }
        }
        export const badMissing = flow<{ readonly ok: boolean }>().step(StepA);
      `),
      "probe-unsure.ts": probeFile(`
        @Service()
        class MakeStep {
          public execute(_s: object) { return { n: 1 }; }
        }
        @Service()
        class UseNStep {
          public execute(s: { readonly n: number }) { return { out: s.n }; }
        }
        export const badUnsure = flow<{ readonly go: boolean }>()
          .when("go", (s) => s.go, (b) => b.step(MakeStep))
          .step(UseNStep);
      `),
      "probe-dup.ts": probeFile(`
        @Service()
        class DupStep {
          public execute(_s: object) { return { x: 2 }; }
        }
        export const badDup = flow<{ readonly x: number }>().step(DupStep);
      `),
      "probe-end-result.ts": probeFile(`
        @Service()
        class EndStrStep {
          public execute(_s: object, ctx: StepContext) { return ctx.end("bad"); }
        }
        export const badEnd = flow<object, number>().end(EndStrStep);
      `),
      "probe-match-incomplete.ts": probeFile(`
        export const badMatch = flow<{ readonly mode: "a" | "b" }>().match("mode", {
          a: (b) => b.derive("x", () => ({ v: 1 })),
        });
      `),
      "probe-match-nonliteral.ts": probeFile(`
        export const badMatchKey = flow<{ readonly mode: string }>().match("mode", {});
      `),
      "probe-parallel-collide.ts": probeFile(`
        @Service()
        class P1 {
          public execute(_s: object) { return { k: 1 }; }
        }
        @Service()
        class P2 {
          public execute(_s: object) { return { k: 2 }; }
        }
        export const badPar = flow<object>().parallel("par", {
          one: (b) => b.step(P1),
          two: (b) => b.step(P2),
        });
      `),
      "probe-fragment-missing.ts": probeFile(`
        @Service()
        class FragNeedStep {
          public execute(s: { readonly z: string }) { return { out: s.z }; }
        }
        const frag = fragment<{ readonly z: string }>("f").step(FragNeedStep);
        export const badFrag = flow<{ readonly a: number }>().use(frag);
      `),
      "probe-workflow-mismatch.ts": probeFile(`
        const built = flow<{ readonly a: number }, string>().finish((s) => String(s.a));
        @Workflow({ name: "mismatch", description: "Mismatched input.", flow: built })
        export class MismatchWorkflow extends FlowWorkflowBase<typeof built> {
          public override commandInput() { return { wrong: true }; }
        }
      `),
      "probe-60-steps.ts": probeFile(`
        @Service()
        class IncStep {
          public execute(_s: object) { return {}; }
        }
        const s0 = flow<{ readonly start: number }, number>().derive("d0", () => ({ p0: 0 }));
        ${Array.from({ length: 59 }, (_, idx) => `const s${idx + 1} = s${idx}.derive("d${idx + 1}", () => ({ p${idx + 1}: ${idx + 1} }));`).join("\n")}
        export const last = s59.step(IncStep).finish((s) => s.start + s.p0 + s.p59);
      `),
    });

    const byFile = new Map<string, string[]>();

    for (const diagnostic of errors) {
      byFile.set(diagnostic.file, [...(byFile.get(diagnostic.file) ?? []), diagnostic.text]);
    }

    expect(byFile.get("probe-missing.ts")?.join("\n")).toContain("FlowMissingFields");
    expect(byFile.get("probe-unsure.ts")?.join("\n")).toContain("StepNeedsOnEveryPath");
    expect(byFile.get("probe-dup.ts")?.join("\n")).toContain("StepAddsDuplicateKeys");
    expect(byFile.get("probe-end-result.ts")?.join("\n")).toContain("StepEndResultMismatch");
    expect(byFile.get("probe-match-incomplete.ts")).toBeDefined();
    expect(byFile.get("probe-match-nonliteral.ts")?.join("\n")).toContain("MatchNeedsLiteralUnion");
    expect(byFile.get("probe-parallel-collide.ts")?.join("\n")).toContain("ParallelBranchesCollide");
    expect(byFile.get("probe-fragment-missing.ts")?.join("\n")).toContain("FragmentMissingFields");
    expect(byFile.get("probe-workflow-mismatch.ts")).toBeDefined();
    expect(byFile.get("probe-60-steps.ts")).toBeUndefined();
  }, 60_000);
});
