import type { CallUsage } from "../llm/types/llm.ts";

/**
 * Tells how full the context window of a session is before its next request. The size is what the provider counted
 * for the last model step, its input and its output, and an estimate of the text that step has not seen: the results
 * of the tools it called. The estimate is `CHARS_PER_TOKEN` characters a token, which counts code and JSON too high
 * rather than too low, so no tokenizer is needed.
 *
 * A session is full when the next request would not leave the reserve free. The reserve is `RESERVE_SHARE` of the
 * window, and at least `RESERVE_TOKENS` for a window of `RESERVE_TOKENS_FROM` tokens or more: room for the model's
 * reply, for a summary request, and for the error of the estimate. Without a window nothing is ever full.
 */
export class ContextGauge {
  public static readonly RESERVE_SHARE = 0.15;

  public static readonly RESERVE_TOKENS = 16_000;

  public static readonly RESERVE_TOKENS_FROM = 32_000;

  public static readonly CHARS_PER_TOKEN = 3;

  /** The size in tokens from which the session is full, or `undefined` without a window. */
  public readonly ceiling: number | undefined;

  private counted: number | undefined;
  private unseen = 0;

  public constructor(window: number | undefined) {
    if (window === undefined) return;

    const floor = window >= ContextGauge.RESERVE_TOKENS_FROM ? ContextGauge.RESERVE_TOKENS : 0;

    this.ceiling = window - Math.max(Math.floor(window * ContextGauge.RESERVE_SHARE), floor);
  }

  /** The tokens the next request is expected to hold, or `undefined` before the first counted step. */
  public get held(): number | undefined {
    return this.counted;
  }

  /** Counts text that the model step now running has not seen: the result of a tool it called. */
  public add(chars: number): void {
    this.unseen += chars;
  }

  /**
   * Takes the size of the session from the counts of the model step that just ended and the text added while it
   * ran. Returns whether the step had counts; one without them clears unseen tool output and leaves held size as-is.
   */
  public measure(usage: CallUsage): boolean {
    const emptyZero = usage.inputTokens === 0 && (usage.outputTokens ?? 0) === 0;

    if (usage.inputTokens === undefined || emptyZero) {
      this.unseen = 0;

      return false;
    }

    this.counted = usage.inputTokens + (usage.outputTokens ?? 0) + this.tokens(this.unseen);
    this.unseen = 0;

    return true;
  }

  /** Forgets the size, after the session was put together anew: the next counted step tells it again. */
  public clear(): void {
    this.counted = undefined;
    this.unseen = 0;
  }

  /** Whether the next request, with `extraChars` more characters of text, would not leave the reserve free. */
  public full(extraChars = 0): boolean {
    const held = this.counted;

    return this.ceiling !== undefined && held !== undefined && held + this.tokens(extraChars) >= this.ceiling;
  }

  /** Whether a request of `tokens` tokens does not leave the reserve free. */
  public over(tokens: number | undefined): boolean {
    return this.ceiling !== undefined && tokens !== undefined && tokens >= this.ceiling;
  }

  private tokens(chars: number): number {
    return Math.ceil(chars / ContextGauge.CHARS_PER_TOKEN);
  }
}
