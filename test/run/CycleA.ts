import { Scope, Service } from "@asenajs/ioc";
import { Use } from "../../src/index.ts";
import { CycleB } from "./CycleB.ts";

@Service({ name: "test:cycle-a", scope: Scope.PROTOTYPE })
export class CycleA {
  @Use(CycleB)
  public readonly b!: CycleB;
}
