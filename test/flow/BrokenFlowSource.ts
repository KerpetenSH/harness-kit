import { OnStart } from "@asenajs/ioc";
import { Capability } from "../../src/index.ts";

/** A run capability whose `@OnStart` hook always throws `FAILURE`; it counts the hook calls. */
@Capability({ name: "broken-flow-source", description: "A source that cannot be opened.", scope: "run" })
export class BrokenFlowSource {
  public static readonly FAILURE = new Error("the broken flow source cannot be opened");

  public static opened = 0;

  @OnStart()
  public open(): void {
    BrokenFlowSource.opened++;

    throw BrokenFlowSource.FAILURE;
  }
}
