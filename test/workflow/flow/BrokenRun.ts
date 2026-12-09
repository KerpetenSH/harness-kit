import { OnStart } from "@asenajs/ioc";
import { Capability } from "../../../src/index.ts";

@Capability({ name: "broken-run", description: "Always fails when built in a run.", scope: "run" })
export class BrokenRun {
  @OnStart()
  public failBuild(): void {
    throw new Error("run-build-broken");
  }
}
