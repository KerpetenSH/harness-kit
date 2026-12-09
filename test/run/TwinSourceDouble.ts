import { Scope, Service } from "@asenajs/ioc";
import { TwinSource } from "./TwinSource.ts";

@Service({ name: "test:twin", scope: Scope.PROTOTYPE })
export class TwinSourceDouble extends TwinSource {}
