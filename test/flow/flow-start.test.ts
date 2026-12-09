import { beforeEach, describe, expect, test } from "bun:test";
import { type Class, IocApplication } from "@asenajs/ioc";
import {
  KitNames,
  type PermissionGrant,
  PermissionGroupError,
  PermissionGroupSet,
  Run,
  RunGuard,
  RunScope,
  WorkflowRegistry,
} from "../../src/index.ts";
import { errorChain, quietLogger } from "../harness-kit-utils.ts";
import { BrokenFlowSource } from "./BrokenFlowSource.ts";
import { BrokenFlowWorkflow } from "./BrokenFlowWorkflow.ts";
import { BrokenIndexFlowStep } from "./BrokenIndexFlowStep.ts";
import { CallingStep } from "./CallingStep.ts";
import { CallingWorkflow } from "./CallingWorkflow.ts";
import { FlowIndex } from "./FlowIndex.ts";
import { FlowLockedHarness } from "./FlowLockedHarness.ts";
import { FlowLockedTool } from "./FlowLockedTool.ts";
import { FlowLog } from "./FlowLog.ts";
import { FlowSecret } from "./FlowSecret.ts";
import { FlowSecretHarness } from "./FlowSecretHarness.ts";
import { FlowSecretTool } from "./FlowSecretTool.ts";
import { FlowSource } from "./FlowSource.ts";
import { FlowWorkflow } from "./FlowWorkflow.ts";
import { HarnessFlowWorkflow } from "./HarnessFlowWorkflow.ts";
import { HarnessIndexFlowStep } from "./HarnessIndexFlowStep.ts";
import { IndexFlowStep } from "./IndexFlowStep.ts";
import { LockedFlowWorkflow } from "./LockedFlowWorkflow.ts";
import { LockedIndexFlowStep } from "./LockedIndexFlowStep.ts";
import { OuterFlowWorkflow } from "./OuterFlowWorkflow.ts";
import { OuterIndexFlowStep } from "./OuterIndexFlowStep.ts";
import { StrictStep } from "./StrictStep.ts";
import { StrictWorkflow } from "./StrictWorkflow.ts";

const COMPONENTS: readonly Class[] = [
  RunGuard,
  WorkflowRegistry,
  FlowSource,
  FlowIndex,
  IndexFlowStep,
  FlowWorkflow,
  OuterIndexFlowStep,
  OuterFlowWorkflow,
  FlowSecret,
  FlowSecretTool,
  FlowSecretHarness,
  HarnessIndexFlowStep,
  HarnessFlowWorkflow,
  FlowLockedTool,
  FlowLockedHarness,
  LockedIndexFlowStep,
  LockedFlowWorkflow,
  BrokenFlowSource,
  BrokenIndexFlowStep,
  BrokenFlowWorkflow,
  CallingStep,
  CallingWorkflow,
  StrictStep,
  StrictWorkflow,
];

const ALL: PermissionGrant = { group: PermissionGroupSet.ALL, every: true };

async function started(components: readonly Class[] = COMPONENTS): Promise<IocApplication> {
  const app = await IocApplication.create({
    components: [...components],
    instances: { [KitNames.PERMISSION_GROUPS]: new PermissionGroupSet({}) },
    logger: quietLogger(),
  });

  await app.start();

  return app;
}

const app = await started();

async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }

  throw new Error("it did not fail");
}

beforeEach(() => {
  FlowLog.clear();
});

describe("@OnStart on run components", () => {
  test("a starting workflow builds the used run components and awaits their @OnStart hooks, dependencies first", async () => {
    const result = await (await app.resolve(FlowWorkflow)).run({ label: "a" });

    expect(result).toEqual({ indexed: true });
    expect(FlowLog.events).toEqual(["run source a", "run index over a", "flow step flow"]);
  });

  test("each run component builds and runs its @OnStart hook once per run across nested workflows", async () => {
    const result = await (await app.resolve(OuterFlowWorkflow)).run({ label: "b" });

    expect(result).toEqual({ outer: true, indexed: true });
    expect(FlowLog.events).toEqual(["run source b", "flow step outer", "run index over b", "flow step flow"]);
  });

  test("each separate run runs @OnStart hooks again", async () => {
    const workflow = await app.resolve(FlowWorkflow);

    await workflow.run({ label: "one" });
    await workflow.run({ label: "two" });

    expect(FlowLog.events.filter((event) => event.startsWith("run source"))).toEqual([
      "run source one",
      "run source two",
    ]);
  });

  test("admit reports optional tool gaps before steps run when the grant omits an optional capability permission", async () => {
    const workflow = await app.resolve(HarnessFlowWorkflow);

    expect(await workflow.run({ permissions: ["flow:secret"] })).toBe("flow-secret");
    expect(FlowLog.events).toEqual([]);

    expect(await workflow.run({ permissions: [] })).toBe("flow-secret");
    expect(FlowLog.events).toEqual(["gap flow-secret flow_secret flow-secret flow:secret"]);
  });

  test("a run component @OnStart hook that throws ends the workflow with its error before the step executes", async () => {
    const opened = BrokenFlowSource.opened;

    expect(await failure(async () => (await app.resolve(BrokenFlowWorkflow)).run({}))).toBe(BrokenFlowSource.FAILURE);

    expect(FlowLog.events).toEqual([]);
    expect(BrokenFlowSource.opened - opened).toBe(1);
  });

  test("a workflow called from a flow step joins the run and adds new run values", async () => {
    expect(await (await app.resolve(CallingWorkflow)).run({ inner: "c" })).toBe(true);

    expect(FlowLog.events).toEqual(["flow step calling", "run source c", "run index over c", "flow step flow"]);
  });

  test("a starting workflow that brings another value for a key of the run throws an error that names the key", async () => {
    const error = await failure(async () => (await app.resolve(CallingWorkflow)).run({ inner: "c", label: "d" }));

    expect(errorChain(error)).toEqual([
      'the run already has the value "label" and a starting workflow brings another one; a workflow that joins a run may add values, not change them',
    ]);

    expect(FlowLog.events).toEqual(["flow step calling"]);
  });

  test("in a run opened by hand @OnStart runs once right after the build", async () => {
    const run = new Run(ALL, { values: { label: "m" }, container: app.container });
    const index = await run.ready(FlowIndex);

    expect(await run.ready(FlowIndex)).toBe(index);
    expect(await run.ready(FlowSource)).toBeInstanceOf(FlowSource);
    expect(FlowLog.events).toEqual(["run source m", "run index over m"]);
  });

  test("an instance given to the run is taken as it is without building from the container", async () => {
    const run = new Run(ALL, { values: { label: "g" }, container: app.container }).give(FlowSource, new FlowSource());

    run.startFlow();
    expect(await run.ready(FlowSource)).toBeInstanceOf(FlowSource);
    expect(FlowLog.events).toEqual([]);
  });
});

describe("the grant of a run and the harnesses a workflow reaches", () => {
  test("a grant that misses a permission a reached harness cannot run without ends the workflow before anything is built", async () => {
    const workflow = await app.resolve(LockedFlowWorkflow);

    expect(await workflow.run({ permissions: ["flow:secret"] })).toBe("flow-locked");
    expect(FlowLog.events).toEqual(["flow step locked"]);

    FlowLog.clear();

    const refused = await failure(() => workflow.run({ permissions: [] }));

    expect(refused).toBeInstanceOf(PermissionGroupError);

    expect((refused as Error).message).toBe(
      [
        'the permission group "given" cannot start this run:',
        "- harness flow-locked needs the permission flow:secret",
      ].join("\n"),
    );

    expect(FlowLog.events).toEqual([]);
  });

  test("a workflow that joins a run is checked against its own harnesses, not against every harness of the container", async () => {
    const run = new Run({ group: "given", every: false, permissions: [] }, { container: app.container });
    const flow = await app.resolve(FlowWorkflow);
    const locked = await app.resolve(LockedFlowWorkflow);

    expect(await RunScope.enter(run, () => flow.run({ label: "c" }))).toEqual({ indexed: true });

    expect(await failure(() => RunScope.enter(run, () => locked.run({ permissions: [] })))).toBeInstanceOf(
      PermissionGroupError,
    );

    expect(FlowLog.events.includes("flow step locked")).toBe(false);
  });
});

describe("a workflow's admit and rescue", () => {
  test("admit checks the run's grant before the flow steps; rescue turns the error into the result", async () => {
    const workflow = await app.resolve(StrictWorkflow);

    expect(await workflow.run({ group: "kept" })).toBe("passed");
    expect(await workflow.run({ group: "refused" })).toBe("rescued in group refused: the group refused is refused");

    expect(await workflow.run({ group: "kept", crash: true })).toBe(
      "rescued in group kept: the strict flow step crashed",
    );
  });

  test("admit checks the grant of a run the workflow joins", async () => {
    const run = new Run({ group: "refused", every: true }, { container: app.container });
    const workflow = await app.resolve(StrictWorkflow);

    expect(await RunScope.enter(run, () => workflow.run({ group: "kept" }))).toBe(
      "rescued in group kept: the group refused is refused",
    );
  });
});
