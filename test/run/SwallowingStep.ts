import { Inject, Service } from "@asenajs/ioc";
import type { LlmAdapter } from "../../src/index.ts";
import { limits, log } from "../harness-kit-utils.ts";
import { BrokenReadHarness } from "./BrokenReadHarness.ts";
import type { BrokenRunInput } from "./types/run.ts";

/** Runs the broken-read harness once per model, all at the same time, and keeps every error instead of throwing it. */
@Service()
export class SwallowingStep {
  public static readonly caught: unknown[] = [];

  @Inject(BrokenReadHarness)
  private readonly harness!: BrokenReadHarness;

  public async execute(state: BrokenRunInput) {
    const ended = await Promise.all(state.llms.map((llm) => this.attempt(llm)));

    return { ended: ended.length };
  }

  private async attempt(llm: LlmAdapter): Promise<void> {
    try {
      await this.harness.run("request", { llm, limits: limits(), now: () => 0, log });
    } catch (error) {
      SwallowingStep.caught.push(error);
    }
  }
}
