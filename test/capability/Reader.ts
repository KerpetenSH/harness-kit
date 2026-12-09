import { Capability, capabilitySpec } from "../../src/index.ts";
import { Builds } from "./Builds.ts";

@Capability({ name: "reader", description: "Reads a path of the repository.", permission: "repo:read", scope: "run" })
export class Reader {
  public constructor() {
    Builds.made.push(capabilitySpec(new.target).name);
  }

  public read(path: string): string {
    return `entries of ${path}`;
  }
}
