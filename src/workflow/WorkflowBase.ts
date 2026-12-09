import { type Container, ICoreServiceNames, Inject } from "@asenajs/ioc";
import type { CommandArgs } from "../cli/CommandArgs.ts";
import { CommandCall } from "../cli/CommandCall.ts";
import type { CommandSpec } from "../cli/types/cli.ts";
import { FlowPlan } from "../container/FlowPlan.ts";
import { KitNames } from "../container/KitNames.ts";
import type { KitInstances } from "../container/types/container.ts";
import { PermissionGroupSet } from "../permission/PermissionGroupSet.ts";
import type { PermissionGrant } from "../permission/types/permission.ts";
import { Run } from "../run/Run.ts";
import { RunScope } from "../run/RunScope.ts";
import type { RunClass } from "../run/types/run.ts";
import { HarnessWiring } from "../wiring/HarnessWiring.ts";
import type { OptionalGap } from "../wiring/types/wiring.ts";
import { FlowRunner } from "./FlowRunner.ts";
import type { CompleteRunnableFlow } from "./types/flow.ts";
import type { AnyWorkflowSpec, PartClass, PartRegistry, RunningPart } from "./types/workflow.ts";
import { workflowSpec } from "./Workflow.decorator.ts";
import { notPlainObject, stepsToNodes } from "./workflow-utils.ts";

/**
 * A workflow of flow steps or a `flow(...)` graph over one shared state, a container singleton.
 */
export abstract class WorkflowBase<Input extends object, State extends Input, Result> {
  public readonly spec: AnyWorkflowSpec;
  public readonly name: string;

  @Inject(ICoreServiceNames.CONTAINER)
  private readonly container!: Container;

  @Inject(KitNames.PERMISSION_GROUPS)
  private readonly permissionGroups!: KitInstances[KitNames.PERMISSION_GROUPS];

  private parts: PartRegistry | undefined;

  private definedFlow: CompleteRunnableFlow | undefined;

  private program: string | undefined;

  public constructor() {
    this.spec = workflowSpec(new.target);

    this.name = this.spec.name ?? new.target.name;
  }

  /** The command that is running this workflow; read outside a command, it throws. */
  protected get command(): CommandCall {
    return CommandCall.current(`the workflow ${this.name}`);
  }

  /** Optional flow builder hook when neither `steps` nor `flow` is passed to `@Workflow`. */
  protected define(): CompleteRunnableFlow | undefined {
    return undefined;
  }

  /** Returns the `flow(...)` graph declared in `@Workflow({ flow })` or returned by `define()`, if any. */
  public resolvedFlow(): CompleteRunnableFlow | undefined {
    if (this.spec.flow !== undefined) return this.spec.flow as CompleteRunnableFlow;

    if (this.definedFlow !== undefined) return this.definedFlow;

    if (this.spec.steps !== undefined) return undefined;

    const built = this.define();

    if (built === undefined) {
      throw new Error(`the workflow ${this.name} has neither steps, flow, nor a define() method returning a flow`);
    }

    this.definedFlow = built;

    return built;
  }

  protected finish(state: State): Result | Promise<Result> {
    const activeFlow = this.resolvedFlow();

    if (activeFlow === undefined) {
      throw new Error(`the workflow ${this.name} must implement finish(state)`);
    }

    if (activeFlow.finishFn === undefined) {
      throw new Error(`every path of the workflow ${this.name} ends in a branch; finish cannot run`);
    }

    return activeFlow.finishFn(state as object) as Result | Promise<Result>;
  }

  public bind(parts: PartRegistry | readonly RunningPart[]): void {
    if (this.parts !== undefined) throw new Error(`the workflow ${this.name} already has its flow steps`);

    if (!Array.isArray(parts)) {
      this.parts = parts as PartRegistry;

      return;
    }

    const items = parts as readonly RunningPart[];
    const declared = this.spec.steps ?? [];
    const registry = new Map<PartClass, RunningPart>();

    for (let index = 0; index < declared.length; index++) {
      const part = declared[index];
      const running = items[index];

      if (part !== undefined && running !== undefined) registry.set(part, running);
    }

    this.parts = registry;
  }

  /**
   * Marks the workflow as a command of the CLI `program` and gives its command spec. A workflow without a `command`
   * in its spec, or one a second CLI lists, throws.
   */
  public expose(program: string): CommandSpec {
    const { command } = this.spec;

    if (command === undefined) {
      throw new Error(`the CLI ${program} lists the workflow ${this.name}, which has no command in its @Workflow spec`);
    }

    if (this.program !== undefined) {
      throw new Error(`the workflow ${this.name} is listed by two CLIs, ${this.program} and ${program}`);
    }

    this.program = program;

    return command;
  }

  /**
   * Turns the parsed command line into the workflow's input, a plain object. A workflow with a `command` overrides it;
   * a line it cannot take throws a `UsageError`, and the CLI prints the error and the usage.
   */
  public commandInput(_args: CommandArgs): Input {
    throw new Error(`the workflow ${this.name} does not turn a command line into its input; it overrides commandInput`);
  }

  public async run(input: Input): Promise<Result> {
    const { parts } = this;

    if (parts === undefined) {
      throw new Error(
        `the workflow ${this.name} has no flow steps; the WorkflowRegistry gives them when the container starts`,
      );
    }

    const given = notPlainObject(input);

    if (given !== undefined) {
      throw new Error(
        `the workflow ${this.name} got ${given} as its input, not a plain object; the state is a plain record and keeps no getter or method of a class, so pass a plain object`,
      );
    }

    const open = RunScope.find();

    if (open !== undefined) return this.chain(parts, input, open);

    let grant: PermissionGrant;

    try {
      grant = this.grant(input);
    } catch (error) {
      return this.rescue(error, input);
    }

    const run = new Run(grant, { container: this.container });

    return RunScope.enter(run, () => this.chain(parts, input, run));
  }

  public execute(state: Input): Promise<Result> {
    return this.run(state);
  }

  /**
   * The permission group a run this workflow opens for `input` gets. It names none, which gives every permission; a
   * workflow whose input names a group overrides it: `return input.group;`.
   */
  protected group(_input: Input): string | undefined {
    return undefined;
  }

  /**
   * The permission grant of a run this workflow opens for `input`: that of the group `group` names. A group the
   * program does not have throws a `PermissionGroupError`, which `rescue` gets. A workflow overrides it only for a
   * grant that comes from no group.
   */
  protected grant(input: Input): PermissionGrant {
    return this.permissionGroups.grant(this.group(input) ?? PermissionGroupSet.ALL);
  }

  /**
   * Runs once the grant of the run gives every permission the workflow's harnesses cannot run without, whether the
   * workflow opened the run or joined it, before anything of the run is built.
   */
  protected admit(_input: Input, _grant: PermissionGrant, _gaps: readonly OptionalGap[]): void {}

  /**
   * Turns an error that ends the workflow into its result. It throws the error by default.
   */
  protected rescue(error: unknown, _state: NoInfer<Input & Partial<State>>): Result | Promise<Result> {
    throw error;
  }

  private async chain(parts: PartRegistry, input: Input, run: Run): Promise<Result> {
    const runner = new FlowRunner(this.name, parts, run, input);

    try {
      const plan = FlowPlan.of(this.container);
      const workflow = this.constructor as RunClass;

      this.admit(input, run.grant, HarnessWiring.admit(plan.harnesses(workflow, run), run.grant));
      run.join(input);
      run.startFlow();

      await run.prepare(this);

      const activeFlow = this.resolvedFlow();
      const nodes = activeFlow !== undefined ? activeFlow.nodes : stepsToNodes(this.spec.steps ?? []);

      return await runner.execute(nodes, (state) => this.finish(state as State));
    } catch (error) {
      return this.rescue(error, runner.state as Input & Partial<State>);
    }
  }
}
