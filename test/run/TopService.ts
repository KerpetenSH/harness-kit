import { OnStart, Scope, Service } from "@asenajs/ioc";
import { Use } from "../../src/index.ts";
import { BuildOrder } from "./BuildOrder.ts";
import { MiddleService } from "./MiddleService.ts";

@Service({ name: "test:top", scope: Scope.PROTOTYPE })
export class TopService {
  @Use(MiddleService)
  public readonly middle!: MiddleService;

  @OnStart()
  public done(): void {
    BuildOrder.names.push("top");
  }
}
