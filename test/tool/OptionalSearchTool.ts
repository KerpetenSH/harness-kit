import type { z } from "zod";
import { Tool, Use } from "../../src/index.ts";
import { SearchCapability } from "../capability/SearchCapability.ts";
import { grepInput } from "../schemas/fake-schema.ts";
import { ReadingTool } from "./ReadingTool.ts";

@Tool({ name: "maybe_grep", description: "Lists the root and searches when it may.", input: grepInput })
export class OptionalSearchTool extends ReadingTool {
  @Use(SearchCapability, { required: false })
  private readonly searcher: SearchCapability | undefined;

  public execute(input: z.infer<typeof grepInput>): unknown {
    return { entries: this.reader.read("."), matches: this.searcher?.search(input.pattern) ?? null };
  }
}
