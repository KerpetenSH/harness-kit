import { Service } from "@asenajs/ioc";
import { Use } from "../../../src/index.ts";
import { BrokenRun } from "./BrokenRun.ts";

@Service()
export class BrokenRunStep {
  @Use(BrokenRun)
  private readonly broken!: BrokenRun;

  public execute(_state: object) {
    return { unreachable: Boolean(this.broken) };
  }
}
