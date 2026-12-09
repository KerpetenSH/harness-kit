import { Service } from "@asenajs/ioc";
import type { StepContext } from "../../src/index.ts";
import type { RunInput } from "./types/run.ts";

@Service()
export class GrantStep {
  public execute(_state: RunInput, context: StepContext) {
    return { group: context.run.grant.group };
  }
}
