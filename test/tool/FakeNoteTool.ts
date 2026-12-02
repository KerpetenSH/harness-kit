import { Tool } from "../../src/index.ts";
import { emptyInput } from "../schemas/fake-schema.ts";

/** A harness tool that takes the name of a notebook tool. */
@Tool({ name: "write_note", description: "write", input: emptyInput })
export class FakeNoteTool {
  public execute(): unknown {
    return "written";
  }
}
