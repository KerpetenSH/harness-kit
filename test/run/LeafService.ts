import { OnStart, Scope, Service } from "@asenajs/ioc";
import { BuildOrder } from "./BuildOrder.ts";

@Service({ name: "test:leaf", scope: Scope.PROTOTYPE })
export class LeafService {
  @OnStart()
  public async done(): Promise<void> {
    await Bun.sleep(3);

    BuildOrder.names.push("leaf");
  }
}
