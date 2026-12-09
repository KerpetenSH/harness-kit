import { Service } from "@asenajs/ioc";
import { Use } from "../../src/index.ts";
import { BrokenFlowSource } from "./BrokenFlowSource.ts";
import { FlowLog } from "./FlowLog.ts";

@Service()
export class BrokenIndexFlowStep {
  @Use(BrokenFlowSource)
  private readonly source!: BrokenFlowSource;

  public execute(_state: object) {
    FlowLog.events.push("flow step broken");

    return { opened: this.source instanceof BrokenFlowSource };
  }
}
