import { Service } from "@asenajs/ioc";
import { Use } from "../../src/index.ts";
import { FlowLog } from "./FlowLog.ts";
import { FlowSource } from "./FlowSource.ts";
import type { FlowInput } from "./types/flow.ts";

@Service()
export class OuterIndexFlowStep {
  @Use(FlowSource)
  private readonly source!: FlowSource;

  public execute(_state: FlowInput) {
    FlowLog.events.push("flow step outer");

    return { outer: this.source instanceof FlowSource };
  }
}
