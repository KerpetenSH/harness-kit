import { Inject } from "@asenajs/ioc";
import { Tool } from "../../src/index.ts";
import { emptyInput } from "../schemas/fake-schema.ts";

@Tool({ name: "injecting", description: "Takes a value from the container.", input: emptyInput })
export class InjectingRunTool {
  @Inject("search-tag")
  private readonly tag!: string;

  public execute(): unknown {
    return this.tag;
  }
}
