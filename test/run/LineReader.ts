import { Capability } from "../../src/index.ts";

@Capability({ name: "line-reader", description: "Reads a line.", permission: "repo:read", scope: "run" })
export class LineReader {
  public read(path: string): string {
    return `line of ${path}`;
  }
}
