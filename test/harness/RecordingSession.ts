import type { z } from "zod";
import type {
  CallUsage,
  ClosingAnswer,
  FinalizeOutcome,
  LlmSession,
  SessionMessage,
  SummaryOptions,
  SummaryOutcome,
  ToolPhaseHooks,
  ToolPhaseOutcome,
} from "../../src/index.ts";

/** Wraps a session as a caller's recording wrapper does: it records the usage of every call and forwards the rest. */
export class RecordingSession implements LlmSession {
  public readonly usage: CallUsage[] = [];
  private readonly inner: LlmSession;

  public constructor(inner: LlmSession) {
    this.inner = inner;
  }

  public runTools(hooks: ToolPhaseHooks, signal: AbortSignal): Promise<ToolPhaseOutcome> {
    return this.inner.runTools(
      {
        ...hooks,
        onUsage: (usage) => {
          this.usage.push(usage);

          hooks.onUsage(usage);
        },
      },
      signal,
    );
  }

  public send(message: string, stable?: boolean): void {
    this.inner.send?.(message, stable);
  }

  public restart(messages: readonly SessionMessage[]): void {
    this.inner.restart?.(messages);
  }

  public recent(maxChars: number): string {
    return this.inner.recent?.(maxChars) ?? "";
  }

  public async summarize(request: string, signal: AbortSignal, options?: SummaryOptions): Promise<SummaryOutcome> {
    if (this.inner.summarize === undefined) throw new Error("the wrapped session has no summarize");

    const outcome = await this.inner.summarize(request, signal, options);

    this.usage.push(outcome.usage);

    return outcome;
  }

  public closingAnswer<T>(output: z.ZodType<T>): Promise<ClosingAnswer<T> | undefined> {
    return this.inner.closingAnswer(output);
  }

  public async finalize<T>(request: string, output: z.ZodType<T>, signal: AbortSignal): Promise<FinalizeOutcome<T>> {
    const outcome = await this.inner.finalize(request, output, signal);

    this.usage.push(...outcome.usage);

    return outcome;
  }
}
