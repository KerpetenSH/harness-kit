import { Inject } from "@asenajs/ioc";
import { Capability } from "../../src/index.ts";

@Capability({
  name: "tagged-search",
  description: "Finds a pattern under a tag.",
  permission: "repo:search",
  scope: "run",
})
export class TaggedSearch {
  @Inject("search-tag")
  private readonly tag!: string;

  public search(pattern: string): string[] {
    return [`${this.tag}:${pattern}`];
  }
}
