import { OnStart, Scope, Service } from "@asenajs/ioc";
import { Use } from "../../src/index.ts";
import { BuildOrder } from "./BuildOrder.ts";
import { LeafService } from "./LeafService.ts";

@Service({ name: "test:middle", scope: Scope.PROTOTYPE })
export class MiddleService {
  @Use(LeafService)
  public readonly leaf!: LeafService;

  @OnStart()
  public done(): void {
    BuildOrder.names.push(this.leaf instanceof LeafService ? "middle" : "middle without its leaf");
  }
}
