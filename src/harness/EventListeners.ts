import { errorMessage } from "../harness-kit-utils.ts";
import type { CallUsage, LlmToolCall, LlmToolResult } from "../llm/types/llm.ts";
import type { HarnessEvents, HarnessLogger } from "./types/harness.ts";

/**
 * The event listeners of one harness run, each told every event in the order they were given. A listener that throws
 * ends the run with its error, unless it is marked `isolate`: then a warning names it and it gets no further event.
 */
export class EventListeners {
  /** Whether a listener takes the model's text piece by piece, which makes the run stream its model calls. */
  public readonly streams: boolean;
  private readonly live: HarnessEvents[];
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

  private tell(event: string, call: (listener: HarnessEvents) => void): void {
    for (const listener of [...this.live]) {
      try {
        call(listener);
      } catch (error) {
        if (listener.isolate !== true) throw error;

        this.live.splice(this.live.indexOf(listener), 1);

        this.log.warn("event listener dropped", {
          harness: this.harness,
          listener: this.names.get(listener),
          event,
          error: errorMessage(error),
        });
      }
    }
  }
}
