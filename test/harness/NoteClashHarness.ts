import type { z } from "zod";
import { Harness, HarnessBase } from "../../src/index.ts";
import { testOutput } from "../schemas/fake-schema.ts";
import { FakeNoteTool } from "../tool/FakeNoteTool.ts";

/** A harness with a tool of its own that is named like a notebook tool. */
@Harness({ name: "note-clash", tools: [FakeNoteTool], permissions: [] })
export class NoteClashHarness extends HarnessBase<string, z.infer<typeof testOutput>> {
  protected override readonly output = testOutput;
  protected override readonly finalizeRequest = "report now";

  protected instructions(): string {
    return "find bugs";
  }

  protected context(): string {
    return "diff";
  }
}
