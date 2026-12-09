import { z } from "zod";
import { Tool, Use } from "../../src/index.ts";
import { SearchCapability } from "../capability/SearchCapability.ts";

@Tool({ description: "Searches with optional capability.", input: z.strictObject({}) })
export class InferredTool {
  @Use(SearchCapability, { optional: true })
  private readonly search: SearchCapability | undefined;

  public execute(): unknown {
    return { searched: this.search !== undefined };
  }
}
