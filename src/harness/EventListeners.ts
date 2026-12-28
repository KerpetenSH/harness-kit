import { errorMessage } from "../harness-kit-utils.ts";
import type { CallUsage, LlmToolCall, LlmToolResult } from "../llm/types/llm.ts";
import type { RunFailure } from "../run/types/run.ts";
import type { Assignment, HarnessEvents, HarnessLogger } from "./types/harness.ts";

/**
 * The event listeners of one harness run, told every event in the order given. One that throws ends the run, unless
 * it is marked `isolate`: then it is dropped with a warning. A promise that rejects is a throw, seen at the next event.
 */
export class EventListeners {
  /** Whether a listener takes the model's text piece by piece, which makes the run stream its model calls. */
  public readonly streams: boolean;
  private live: HarnessEvents[];
  private late: RunFailure | undefined;
  private readonly names = new Map<HarnessEvents, string>();
  private readonly harness: string;
  private readonly log: HarnessLogger;

  public constructor(
    events: HarnessEvents | readonly HarnessEvents[] | undefined,
    harness: string,
    log: HarnessLogger,
  ) {
    const given = [events ?? []].flat();

    for (const [index, listener] of given.entries()) {
      this.names.set(listener, listener.name ?? `listener ${index + 1}`);
    }

    this.live = [...given];
    this.streams = given.some((listener) => listener.onText !== undefined);
    this.harness = harness;
    this.log = log;
  }

  public text(delta: string): void {
    this.tell("onText", (listener) => listener.onText?.(delta));
  }

  public toolStart(call: LlmToolCall): void {
    this.tell("onToolStart", (listener) => listener.onToolStart?.(call));
  }

  public toolEnd(call: LlmToolCall, result: LlmToolResult): void {
    this.tell("onToolEnd", (listener) => listener.onToolEnd?.(call, result));
  }

  public step(usage: CallUsage): void {
    this.tell("onStep", (listener) => listener.onStep?.(usage));
  }

  public assignment(assignment: Assignment, index: number): void {
    this.tell("onAssignment", (listener) => listener.onAssignment?.(assignment, index));
  }

  private tell(event: string, call: (listener: HarnessEvents) => unknown): void {
    if (this.late !== undefined) throw this.late.error;

    for (const listener of [...this.live]) {
      if (!this.live.includes(listener)) continue;

      try {
        const returned = call(listener);

        if (returned instanceof Promise) returned.catch((error: unknown) => this.failed(listener, event, error, true));
      } catch (error) {
        this.failed(listener, event, error, false);
      }
    }
  }

  private failed(listener: HarnessEvents, event: string, error: unknown, late: boolean): void {
    if (listener.isolate !== true) {
      if (!late) throw error;

      this.late ??= { error };

      return;
    }

    if (!this.live.includes(listener)) return;

    this.live = this.live.filter((other) => other !== listener);

    this.log.warn("event listener dropped", {
      harness: this.harness,
      listener: this.names.get(listener),
      event,
      error: this.shown(error),
    });
  }

  private shown(error: unknown): string {
    try {
      return errorMessage(error);
    } catch {
      return "an error that cannot be shown as text";
    }
  }
}
