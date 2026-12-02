import { Harness, HarnessBase } from "../../src/index.ts";

/** A harness that is only run with a notebook: it has no output and no finalize request. */
@Harness({ name: "notes-only", tools: [], permissions: [] })
export class NotesOnlyHarness extends HarnessBase<string, never> {
  protected instructions(): string {
    return "find bugs";
  }

  protected context(): string {
    return "diff";
  }
}
