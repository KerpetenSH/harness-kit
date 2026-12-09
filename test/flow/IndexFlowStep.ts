import { Service } from "@asenajs/ioc";
import { Use } from "../../src/index.ts";
import { FlowIndex } from "./FlowIndex.ts";
import { FlowLog } from "./FlowLog.ts";
import type { FlowInput } from "./types/flow.ts";

@Service()
export class IndexFlowStep {
  @Use(FlowIndex)
  private readonly index!: FlowIndex;

  public execute(_state: FlowInput) {
    FlowLog.events.push("flow step flow");

    return { indexed: this.index instanceof FlowIndex };
  }
}
