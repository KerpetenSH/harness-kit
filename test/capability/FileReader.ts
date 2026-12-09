import { Capability, capabilitySpec } from "../../src/index.ts";
import { Builds } from "./Builds.ts";

@Capability({ name: "file-reader", description: "Reads a file.", permission: "files:read", scope: "run" })
export class FileReader {
  public constructor() {
    Builds.made.push(capabilitySpec(new.target).name);
  }

  public read(path: string): string {
    return `contents of ${path}`;
  }
}
