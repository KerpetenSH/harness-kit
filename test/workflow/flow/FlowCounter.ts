import { Capability } from "../../../src/index.ts";

@Capability({ name: "flow-counter", description: "Counts invocations and tracks build lifecycle.", scope: "run" })
export class FlowCounter {
  public calls = 0;

  public bump(): number {
    this.calls += 1;

    return this.calls;
  }
}
