import { OnStart } from "@asenajs/ioc";
import { Capability } from "../../src/index.ts";
import { FlowLog } from "./FlowLog.ts";

@Capability({
  name: "flow-secret",
  description: "A secret a tool reads.",
  permission: "flow:secret",
  scope: "run",
})
export class FlowSecret {
  @OnStart()
  public open(): void {
    FlowLog.events.push("run secret");
  }

  public read(path: string): string {
    return `secret ${path}`;
  }
}
