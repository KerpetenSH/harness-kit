import type { z } from "zod";
import { Harness, HarnessBase } from "../../src/index.ts";
import { testOutput } from "../schemas/fake-schema.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";
import { CountBook } from "./CountBook.ts";

/** A harness that takes its answer from a `CountBook`; the request names the book's tool. */
@Harness({ name: "book-test", tools: [FakeReadFileTool], permissions: [] })
export class BookTestHarness extends HarnessBase<string, z.infer<typeof testOutput>> {
  protected readonly output = testOutput;
  protected readonly finalizeRequest = "report now";

  protected instructions(): string {
    return "find bugs";
  }

  protected context(): string {
    return "diff";
  }

  protected override answerBook(request: string): CountBook {
    return new CountBook(request);
  }
}
