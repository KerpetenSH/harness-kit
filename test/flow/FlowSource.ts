import { OnStart } from "@asenajs/ioc";
import { Capability, runKey, Use } from "../../src/index.ts";
import { FlowLog } from "./FlowLog.ts";

/** A run capability with an async `@OnStart` hook that reads the run value `label`. */
@Capability({ name: "flow-source", description: "A source opened once per run.", scope: "run" })
export class FlowSource {
  @Use(runKey<string>("label"))
  public readonly label!: string;

  @OnStart()
  public async open(): Promise<void> {
    await Bun.sleep(2);

    FlowLog.events.push(`run source ${this.label}`);
  }
}
