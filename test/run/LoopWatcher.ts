import { Scope, Service } from "@asenajs/ioc";
import { Use } from "../../src/index.ts";
import { LoopService } from "./LoopService.ts";

@Service({ name: "test:loop-watcher", scope: Scope.PROTOTYPE })
export class LoopWatcher {
  @Use(LoopService)
  public readonly loop!: LoopService;
}
