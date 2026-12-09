import { Scope, Service } from "@asenajs/ioc";
import { Use } from "../../src/index.ts";
import { KnotB } from "./KnotB.ts";
import { LeafService } from "./LeafService.ts";

@Service({ name: "test:knot-a", scope: Scope.PROTOTYPE })
export class KnotA {
  @Use(LeafService)
  public readonly leaf!: LeafService;

  @Use(KnotB)
  public readonly b!: KnotB;
}
