import { Scope, Service } from "@asenajs/ioc";
import { Use } from "../../src/index.ts";

@Service({ name: "test:loop", scope: Scope.PROTOTYPE })
export class LoopService {
  @Use(LoopService)
  public readonly self!: LoopService;
}
