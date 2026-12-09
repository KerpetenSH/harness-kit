import { Capability, capabilitySpec } from "../../src/index.ts";
import { Builds } from "./Builds.ts";

@Capability({ name: "command-runner", description: "Runs a command.", permission: "commands:run", scope: "run" })
export class CommandRunner {
  public constructor() {
    Builds.made.push(capabilitySpec(new.target).name);
  }

  public run(command: string): string {
    return `ran ${command}`;
  }
}
