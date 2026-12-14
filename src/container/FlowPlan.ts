import { ComponentConstants, type Container, getChainedTypedMetadata, getOwnTypedMetadata } from "@asenajs/ioc";
import { CapabilityUses } from "../capability/CapabilityUses.ts";
import { harnessSpec } from "../harness/Harness.decorator.ts";
import type { HarnessClass } from "../harness/types/harness.ts";
import { UnmarkedClassError } from "../metadata/UnmarkedClassError.ts";
import type { Run } from "../run/Run.ts";
import type { RunClass } from "../run/types/run.ts";
import { toolSpec } from "../tool/Tool.decorator.ts";
import { registeredName } from "./container-utils.ts";
import { KitKinds } from "./KitKinds.ts";
import type { FlowEdge } from "./types/container.ts";

/**
 * What each workflow of a container reaches when it starts, worked out once when the container starts. From the
 * workflow's own flow steps and `@Inject`/`@Use` fields it follows `@Use` and `@Inject`, a harness to its tools and
 * every class to what it takes in turn; it stops at a nested workflow, which reaches its own when it starts. A tool's
 * `@Use` is followed only when the run's grant gives the capability's permission. A harness's tools are its own: the
 * `tools` a single harness run is given are not in the plan, and that run checks them when it starts.
 */
export class FlowPlan {
  private static readonly PLANS = new WeakMap<Container, FlowPlan>();

  private readonly container: Container;
  private readonly roots = new Map<RunClass, readonly RunClass[]>();
  private readonly edges = new Map<RunClass, readonly FlowEdge[]>();

  public constructor(container: Container, workflows: ReadonlyMap<RunClass, readonly RunClass[]>) {
    this.container = container;

    for (const [workflow, steps] of workflows) {
      const ownEdges = this.directDependencies(workflow).filter((dep) => !FlowPlan.isWorkflow(dep));
      const stepRoots = steps.filter((step) => !FlowPlan.isWorkflow(step)).map((step) => this.registered(step));
      const roots = [...new Set([...stepRoots, ...ownEdges])];

      this.roots.set(workflow, roots);

      for (const root of roots) this.walk(root);
    }
  }

  /** The plan of the container; a container whose `WorkflowRegistry` did not start has none, and that throws. */
  public static of(container: Container): FlowPlan {
    const plan = FlowPlan.PLANS.get(container);

    if (plan === undefined) {
      throw new Error("the container has no flow plan; its WorkflowRegistry makes one when the container starts");
    }

    return plan;
  }

  public static keep(container: Container, plan: FlowPlan): void {
    FlowPlan.PLANS.set(container, plan);
  }

  private static isWorkflow(target: object): boolean {
    return getOwnTypedMetadata<boolean>(KitKinds.WORKFLOW, target) === true;
  }

  private static isTool(target: object): boolean {
    try {
      toolSpec(target);

      return true;
    } catch (error) {
      if (error instanceof UnmarkedClassError) return false;

      throw error;
    }
  }

  private static tools(target: object): readonly RunClass[] {
    return FlowPlan.harnessName(target) === undefined ? [] : harnessSpec(target).tools;
  }

  private static harnessName(target: object): string | undefined {
    try {
      return harnessSpec(target).name;
    } catch (error) {
      if (error instanceof UnmarkedClassError) return undefined;

      throw error;
    }
  }

  /**
   * The harnesses `workflow` reaches in `run`, sorted by harness name: the ones its own flow steps can call. The
   * harnesses of a nested workflow are that workflow's.
   */
  public harnesses(workflow: RunClass, run: Run): readonly HarnessClass[] {
    const named: [string, HarnessClass][] = [];

    for (const target of this.seen(workflow, run)) {
      const name = FlowPlan.harnessName(target);

      if (name !== undefined) named.push([name, target]);
    }

    named.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

    return named.map(([, harness]) => harness);
  }

  private seen(workflow: RunClass, run: Run): ReadonlySet<RunClass> {
    const roots = this.roots.get(workflow);

    if (roots === undefined) {
      throw new Error(`the flow plan does not know the workflow class ${workflow.name}; it knows the registered ones`);
    }

    const seen = new Set<RunClass>();
    const open = [...roots];

    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      if (seen.has(next)) continue;

      seen.add(next);

      for (const edge of this.edges.get(next) ?? []) {
        if (edge.gate === undefined || run.gives(edge.gate)) open.push(edge.target);
      }
    }

    return seen;
  }

  private registered(target: RunClass): RunClass {
    const name = registeredName(this.container, target);

    if (name === undefined || this.container.isOverridden(name)) return target;

    const entry = this.container.services[name];

    return entry === undefined || Array.isArray(entry) ? target : entry.Class;
  }

  private directDependencies(owner: RunClass): readonly RunClass[] {
    const targets: RunClass[] = [];

    for (const use of CapabilityUses.of(owner)) targets.push(this.registered(use.capability));

    const injected = getChainedTypedMetadata<Record<string, string | undefined>>(
      ComponentConstants.DependencyKey,
      owner,
    );

    for (const name of Object.values(injected)) {
      if (name === undefined || this.container.isOverridden(name)) continue;

      const entry = this.container.services[name];

      for (const service of entry === undefined ? [] : [entry].flat()) targets.push(service.Class);
    }

    return targets;
  }

  private walk(start: RunClass): void {
    const open = [start];

    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      if (this.edges.has(next)) continue;

      const edges = this.edgesOf(next);

      this.edges.set(next, edges);
      open.push(...edges.map((edge) => edge.target));
    }
  }

  private edgesOf(owner: RunClass): readonly FlowEdge[] {
    if (FlowPlan.isWorkflow(owner)) return [];

    const gated = FlowPlan.isTool(owner);
    const edges: FlowEdge[] = [];

    for (const use of CapabilityUses.of(owner)) {
      edges.push({ target: this.registered(use.capability), gate: gated ? use.capability : undefined });
    }

    const injected = getChainedTypedMetadata<Record<string, string | undefined>>(
      ComponentConstants.DependencyKey,
      owner,
    );

    for (const name of Object.values(injected)) {
      if (name === undefined || this.container.isOverridden(name)) continue;

      const entry = this.container.services[name];

      for (const service of entry === undefined ? [] : [entry].flat())
        edges.push({ target: service.Class, gate: undefined });
    }

    for (const tool of FlowPlan.tools(owner)) edges.push({ target: this.registered(tool), gate: undefined });

    return edges;
  }
}
