import { OnStart, Scope, Service } from "@asenajs/ioc";

@Service({ name: "flow-hook-tracker", scope: Scope.PROTOTYPE })
export class FlowHookTracker {
  public readonly started: string[] = [];

  @OnStart()
  public record(): void {
    this.started.push("hook");
  }
}
