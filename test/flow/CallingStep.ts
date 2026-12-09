import { Inject, Service } from "@asenajs/ioc";
import { FlowLog } from "./FlowLog.ts";
import { FlowWorkflow } from "./FlowWorkflow.ts";
import type { CallInput } from "./types/flow.ts";

@Service()
export class CallingStep {
  @Inject(FlowWorkflow)
  private readonly flow!: FlowWorkflow;

  public async execute(state: CallInput) {
    FlowLog.events.push("flow step calling");

    const { indexed } = await this.flow.run({ label: state.inner });

    return { called: indexed };
  }
}
