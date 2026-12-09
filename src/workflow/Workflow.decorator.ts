import { defineComponent } from "@asenajs/ioc";
import { KitKinds } from "../container/KitKinds.ts";
import { kebabName } from "../harness-kit-utils.ts";
import { ClassMetadata } from "../metadata/ClassMetadata.ts";
import type { CheckFlowMatchesWorkflow } from "./types/checks.ts";
import type { CompleteRunnableFlow, FlowSpec } from "./types/flow.ts";
import type {
  AnyWorkflowDeclaration,
  AnyWorkflowSpec,
  Chain,
  DefineWorkflowDeclaration,
  PartClass,
  WorkflowDeclaration,
} from "./types/workflow.ts";
import type { WorkflowBase } from "./WorkflowBase.ts";

const SPECS = new ClassMetadata<AnyWorkflowSpec>("Workflow");

/**
 * Marks a workflow class, registers it as a container component named `workflow:<name>` and checks its steps or
 * flow builder definition at compile time. When `name` is omitted, it is derived from the class name in kebab-case
 * without any trailing `Workflow` suffix.
 */
export function Workflow<const Parts extends readonly PartClass[]>(
  spec: WorkflowDeclaration<Parts>,
): <Input extends object, State extends Input, Result>(
  target: (abstract new () => WorkflowBase<Input, State, Result>) & Chain<Parts, Input, State, Result>,
) => void;

export function Workflow<F extends CompleteRunnableFlow>(
  spec: FlowSpec<F>,
): <Input extends object, State extends Input, Result>(
  target: (abstract new () => WorkflowBase<Input, State, Result>) & CheckFlowMatchesWorkflow<F, Input, Result>,
) => void;

export function Workflow(
  spec: DefineWorkflowDeclaration,
): <Input extends object, State extends Input, Result>(
  target: abstract new () => WorkflowBase<Input, State, Result>,
) => void;

export function Workflow(declaration: AnyWorkflowDeclaration) {
  const { command } = declaration;

  for (const flag of command?.oneOf?.flags ?? []) {
    if (command !== undefined && Object.hasOwn(command.options, flag)) {
      throw new Error(`the ${command.name} flag --${flag} has the name of an option of the command`);
    }
  }

  return <Input extends object, State extends Input, Result>(
    target: abstract new () => WorkflowBase<Input, State, Result>,
  ): void => {
    const resolvedName = declaration.name ?? kebabName(target.name, "Workflow");
    const spec = { ...declaration, name: resolvedName } as AnyWorkflowSpec;

    SPECS.set(target, spec);
    defineComponent(KitKinds.WORKFLOW, `workflow:${resolvedName}`)(target);
  };
}

export function workflowSpec(target: object): AnyWorkflowSpec {
  return SPECS.get(target);
}
