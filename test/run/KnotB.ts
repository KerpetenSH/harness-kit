import { Scope, Service } from "@asenajs/ioc";

/** The test closes the cycle by giving it a `@Use` of `KnotA`, which this file cannot import. */
@Service({ name: "test:knot-b", scope: Scope.PROTOTYPE })
export class KnotB {}
