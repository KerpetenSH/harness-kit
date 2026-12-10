import type { DeadlineTimer } from "./types/budget.ts";

/**
 * The clock of one harness run's deadlines: the time of the run's `now`, less the time the clock stood. While it
 * stands, as inside `offTheClock`, no deadline is reached.
 */
export class DeadlineClock {
  private static readonly MAX_TIMER_MS = 2 ** 31 - 1;

  private readonly source: () => number;
  private readonly timers = new Set<DeadlineTimer>();
  private waits = 0;
  private stoodSince = 0;
  private stood = 0;
  private closed = false;

  public constructor(now: () => number) {
    this.source = now;
  }

  public readonly now = (): number => {
    const standing = this.waits > 0 ? this.source() - this.stoodSince : 0;

    return this.source() - this.stood - standing;
  };

  /** A signal that aborts when the clock reaches `at`, and never once the clock is closed. */
  public deadline(at: number): AbortSignal {
    const timer: DeadlineTimer = {
      left: Math.max(0, at - this.now()),
      armedAt: 0,
      controller: new AbortController(),
      handle: undefined,
    };

    if (this.closed) return timer.controller.signal;

    this.timers.add(timer);

    if (this.waits === 0) this.arm(timer);

    return timer.controller.signal;
  }

  /** Stops the clock until `resume` was called as often as `stop`. */
  public stop(): void {
    if (this.waits === 0) {
      this.stoodSince = this.source();

      for (const timer of this.timers) this.disarm(timer);
    }

    this.waits++;
  }

  public resume(): void {
    if (this.waits === 0) throw new Error("the deadline clock was resumed more often than it was stopped");

    this.waits--;

    if (this.waits > 0) return;

    this.stood += this.source() - this.stoodSince;

    if (this.closed) return;

    for (const timer of this.timers) this.arm(timer);
  }

  public close(): void {
    this.closed = true;

    for (const timer of this.timers) this.disarm(timer);

    this.timers.clear();
  }

  private arm(timer: DeadlineTimer): void {
    timer.armedAt = performance.now();
    timer.handle = setTimeout(() => this.ring(timer), Math.min(timer.left, DeadlineClock.MAX_TIMER_MS));
    timer.handle.unref();
  }

  private disarm(timer: DeadlineTimer): void {
    if (timer.handle === undefined) return;

    clearTimeout(timer.handle);
    timer.handle = undefined;
    timer.left = Math.max(0, timer.left - (performance.now() - timer.armedAt));
  }

  private ring(timer: DeadlineTimer): void {
    timer.handle = undefined;
    timer.left -= performance.now() - timer.armedAt;

    if (this.closed || this.waits > 0) return;

    if (timer.left >= 1) {
      this.arm(timer);

      return;
    }

    this.timers.delete(timer);
    timer.controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
  }
}
