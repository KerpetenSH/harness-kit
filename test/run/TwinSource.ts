import { Scope, Service } from "@asenajs/ioc";

@Service({ name: "test:twin", scope: Scope.PROTOTYPE })
export class TwinSource {
  public static built = 0;

  public constructor() {
    TwinSource.built++;
  }
}
