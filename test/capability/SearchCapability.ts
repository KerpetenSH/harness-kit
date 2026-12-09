import { Capability, capabilitySpec } from "../../src/index.ts";
import { Builds } from "./Builds.ts";

@Capability({ name: "search", description: "Finds a pattern.", permission: "repo:search", scope: "run" })
export class SearchCapability {
  public constructor() {
    Builds.made.push(capabilitySpec(new.target).name);
  }

  public search(pattern: string): string[] {
    return [pattern];
  }
}
