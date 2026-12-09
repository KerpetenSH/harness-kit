import { Capability } from "../../src/index.ts";

@Capability({ name: "marker", description: "Tells one run from another.", permission: "marker:read" })
export class Marker {
  public readonly id: number;

  public constructor(id: number) {
    this.id = id;
  }
}
