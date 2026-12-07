import type { FlowInput, FlowResult, FlowState } from "./types/checks.ts";
import type { CompleteRunnableFlow } from "./types/flow.ts";
import { workflowSpec } from "./Workflow.decorator.ts";
import { WorkflowBase } from "./WorkflowBase.ts";

/**
 * Base class for workflows built with `flow(...)`. Automatically derives `Input`, `State`, and `Result`
 * from `typeof myFlow` and implements `finish` via the flow's `.finish(...)` mapper.
 */
export abstract class FlowWorkflowBase<F extends CompleteRunnableFlow> extends WorkflowBase<
  FlowInput<F>,
  FlowInput<F> & FlowState<F>,
  FlowResult<F>
> {
  protected finish(state: FlowInput<F> & FlowState<F>): FlowResult<F> | Promise<FlowResult<F>> {
    const spec = workflowSpec(this.constructor);

    if (spec.flow === undefined) {
      throw new Error(`the workflow ${this.name} is missing its @Workflow flow definition`);
    }

    const { finishFn } = spec.flow;

    if (finishFn === undefined) {
      throw new Error(`every path of the workflow ${this.name} ends in a branch; finish cannot run`);
    }

    return finishFn(state as object) as FlowResult<F> | Promise<FlowResult<F>>;
  }
}
