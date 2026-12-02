import type { z } from "zod";
import { Harness, HarnessBase } from "../../src/index.ts";
import { testOutput } from "../schemas/fake-schema.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";
import { CountBook } from "./CountBook.ts";

/** A harness whose `CountBook` is complete once its sum reaches the number in the request. */
@Harness({ name: "full-book-test", tools: [FakeReadFileTool], permissions: [] })
export class FullBookHarness extends HarnessBase<number, z.infer<typeof testOutput>> {
  protected readonly output = testOutput;
  protected readonly finalizeRequest = "report now";

  protected instructions(): string {
    return "find bugs";
  }

  protected context(): string {
    return "diff";
  }

  protected override answerBook(request: number): CountBook {
    return new CountBook("add", request);
  }
}
