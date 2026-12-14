import { Tool, Use } from "../../src/index.ts";
import { Builds } from "../capability/Builds.ts";
import { SearchCapability } from "../capability/SearchCapability.ts";
import { grepInput } from "../schemas/fake-schema.ts";

@Tool({ name: "counted_search", description: "Counts how often it is made.", input: grepInput })
export class CountedRunTool {
  @Use(SearchCapability)
  private readonly searcher!: SearchCapability;

  public constructor() {
    Builds.made.push("counted_search");
  }

  public execute(): unknown {
    return this.searcher.search("x");
  }
}
