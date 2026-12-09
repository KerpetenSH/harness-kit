import { type Container, ICoreServiceNames, Inject, OnStart, Service } from "@asenajs/ioc";
import type { RunClass } from "../run/types/run.ts";
import { WiringError } from "../wiring/WiringError.ts";
import { FlowTree } from "../workflow/FlowTree.ts";
import type { PartClass, RunningPart } from "../workflow/types/workflow.ts";
import type { WorkflowBase } from "../workflow/WorkflowBase.ts";
import { registeredName, unregisteredUses } from "./container-utils.ts";
import { FlowPlan } from "./FlowPlan.ts";
import { KitKinds } from "./KitKinds.ts";

/**
 * Gives each workflow of the container its flow steps when the container starts and works out the container's
 * `FlowPlan`, what each workflow reaches when it starts.
 */
@Service("harness-kit:workflow-registry")
export class WorkflowRegistry {
  @Inject(ICoreServiceNames.CONTAINER)
  private readonly container!: Container;

  @OnStart()
  public async assemble(): Promise<void> {
    const workflows = (
      await this.container.resolveAll<WorkflowBase<object, object, unknown>>(KitKinds.WORKFLOW)
    ).flat();

    const problems: string[] = [];
    const ready: [WorkflowBase<object, object, unknown>, Map<PartClass, RunningPart>][] = [];

    for (const workflow of workflows) {
      const registry = new Map<PartClass, RunningPart>();
      const defined = workflow.resolvedFlow();

      const target =
        defined !== undefined && workflow.spec.flow === undefined ? defined : (workflow.constructor as PartClass);

      const places = new FlowTree(target).places();

      for (const { part, place } of places) {
        const name = registeredName(this.container, part);

        if (name === undefined) {
          problems.push(
            place === ""
              ? `workflow ${workflow.name} lists ${part.name}, which is not registered in the container`
              : `workflow ${workflow.name} lists ${part.name}, ${place}, which is not registered in the container`,
          );

          continue;
        }

        if (registry.has(part)) continue;

        problems.push(...unregisteredUses(this.container, part, `flow step ${part.name}`));
        registry.set(part, (await this.container.resolve(name)) as RunningPart);
      }

      ready.push([workflow, registry]);
    }

    if (problems.length > 0) throw new WiringError([...new Set(problems)]);

    const steps = new Map<RunClass, readonly RunClass[]>();

    for (const [workflow, registry] of ready) {
      steps.set(workflow.constructor as RunClass, [...registry.keys()]);
    }

    FlowPlan.keep(this.container, new FlowPlan(this.container, steps));

    for (const [workflow, registry] of ready) workflow.bind(registry);
  }
}
