import { Capability, runKey, Use } from "../../src/index.ts";

/** A singleton capability that counts its builds and reads the run value `label` of the run it is read in. */
@Capability({ name: "shared-source", description: "A source shared by every run.", permission: "repo:read" })
export class SharedSource {
  public static built = 0;

  @Use(runKey<string>("label"))
  public readonly label!: string;

  public constructor() {
    SharedSource.built++;
  }
}
