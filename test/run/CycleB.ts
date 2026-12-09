import { Scope, Service } from "@asenajs/ioc";

/** The test closes the cycle by giving it a `@Use` of `CycleA`, which this file cannot import. */
@Service({ name: "test:cycle-b", scope: Scope.PROTOTYPE })
export class CycleB {}
