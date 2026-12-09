import { OnStart, Scope, Service } from "@asenajs/ioc";
import { Use } from "../../src/index.ts";
import { FlowLog } from "./FlowLog.ts";
import { FlowSource } from "./FlowSource.ts";

/** A run service over the flow source, initialized with `@OnStart`. */
@Service({ name: "test:flow-index", scope: Scope.PROTOTYPE })
export class FlowIndex {
  @Use(FlowSource)
  private readonly source!: FlowSource;

  @OnStart()
  public index(): void {
    FlowLog.events.push(`run index over ${this.source.label}`);
  }
}
