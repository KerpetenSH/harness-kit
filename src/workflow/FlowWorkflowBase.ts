import type { FlowInput, FlowResult, FlowState } from "./types/checks.ts";
import type { CompleteRunnableFlow } from "./types/flow.ts";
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
  protected override finish(state: FlowInput<F> & FlowState<F>): FlowResult<F> | Promise<FlowResult<F>> {
    const activeFlow = this.resolvedFlow();

    if (activeFlow === undefined) {
      throw new Error(`the workflow ${this.name} is missing its @Workflow flow definition`);
    }

    const { finishFn } = activeFlow;

    if (finishFn === undefined) {
      throw new Error(`every path of the workflow ${this.name} ends in a branch; finish cannot run`);
    }

    return finishFn(state as object) as FlowResult<F> | Promise<FlowResult<F>>;
  }
}
