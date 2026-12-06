import type { ModelMessage, ToolResultPart } from "ai";
import { sentChars } from "../../harness-kit-utils.ts";
import type { TranscriptUnit } from "./types/adapter.ts";

/**
 * The messages of a session as plain text. A step is a reply of the model with the results of the tools it called;
 * a user message stands alone. A step can be written at four levels of detail: whole, with its tool results cut,
 * without its tool results, and left out. A user message is always written whole.
 */
export class SessionTranscript {
  /** The characters kept of a cut tool result or tool input: half from its start and half from its end. */
  public static readonly CLIP_CHARS = 2_000;

  private static readonly WHOLE = 0;

  private static readonly CLIPPED = 1;

  private static readonly BARE = 2;

  private static readonly OMITTED = 3;

  private static readonly SEPARATOR = "\n\n";

  private readonly units: readonly TranscriptUnit[];

  public constructor(messages: readonly ModelMessage[]) {
    this.units = this.grouped(messages);
  }

  /**
   * The whole transcript, shortened until it has at most `maxChars` characters: the oldest steps lose detail first,
   * one level at a time, and every step reaches a level before any reaches the next. The newest step is never left
   * out, so the text can stay longer than `maxChars`. A line at the top says how many steps were left out.
   */
  public fitted(maxChars: number): string {
    const levels = this.units.map(() => SessionTranscript.WHOLE);
    const newest = this.units.findLastIndex((unit) => unit.step);
    let total = this.length(levels);

    for (const level of [SessionTranscript.CLIPPED, SessionTranscript.BARE, SessionTranscript.OMITTED]) {
      for (const [index, unit] of this.units.entries()) {
        if (total <= maxChars) break;
        if (!unit.step || (level === SessionTranscript.OMITTED && index === newest)) continue;

        levels[index] = level;
        total = this.length(levels);
      }
    }

    const omitted = levels.filter((level) => level === SessionTranscript.OMITTED).length;
    const texts = this.units.flatMap((unit, index) => this.rendered(unit, levels[index] as number));
    const note = omitted === 0 ? [] : [`[${omitted} older ${omitted === 1 ? "step" : "steps"} left out]`];

    return [...note, ...texts].join(SessionTranscript.SEPARATOR);
  }

  /**
   * The newest steps, at most `maxChars` characters: as many whole steps as fit, counted from the newest. When the
   * newest step alone is longer, it is written with less detail, and at last cut in its middle.
   */
  public recent(maxChars: number): string {
    const steps = this.units.filter((unit) => unit.step);
    const kept: string[] = [];
    let total = 0;

    for (const step of steps.toReversed()) {
      const text = step.renders[SessionTranscript.WHOLE] as string;
      const size = text.length + SessionTranscript.SEPARATOR.length;

      if (total + size > maxChars) break;

      kept.unshift(text);
      total += size;
    }

    if (kept.length > 0) return kept.join(SessionTranscript.SEPARATOR);

    const newest = steps.at(-1);

    if (newest === undefined) return "";

    const shorter = [SessionTranscript.CLIPPED, SessionTranscript.BARE]
      .map((level) => newest.renders[level] as string)
      .find((text) => text.length <= maxChars);

    return shorter ?? this.clipped(newest.renders[SessionTranscript.BARE] as string, maxChars);
  }

  private length(levels: readonly number[]): number {
    let total = 0;

    for (const [index, unit] of this.units.entries()) {
      const level = levels[index] as number;

      if (level !== SessionTranscript.OMITTED) total += (unit.renders[level] as string).length + 2;
    }

    return total;
  }

  private rendered(unit: TranscriptUnit, level: number): string[] {
    return level === SessionTranscript.OMITTED ? [] : [unit.renders[level] as string];
  }

  private grouped(messages: readonly ModelMessage[]): TranscriptUnit[] {
    const groups: ModelMessage[][] = [];

    for (const message of messages) {
      const open = groups.at(-1);

      if (message.role === "tool" && open !== undefined && open[0]?.role === "assistant") open.push(message);
      else groups.push([message]);
    }

    return groups.map((group) => {
      const step = group[0]?.role !== "user" && group[0]?.role !== "system";
      const whole = this.text(group, SessionTranscript.WHOLE);

      return {
        step,
        renders: step
          ? [whole, this.text(group, SessionTranscript.CLIPPED), this.text(group, SessionTranscript.BARE)]
          : [whole, whole, whole],
      };
    });
  }

  private text(group: readonly ModelMessage[], level: number): string {
    return group
      .flatMap((message) => this.lines(message, level))
      .filter((line) => line !== "")
      .join("\n");
  }

  private lines(message: ModelMessage, level: number): string[] {
    if (typeof message.content === "string") return [`[${message.role}] ${message.content}`];

    const lines: string[] = [];

    for (const part of message.content) {
      if (part.type === "text") lines.push(`[${message.role}] ${part.text}`);

      if (part.type === "tool-call") {
        const input = JSON.stringify(part.input) ?? "";

        lines.push(`[call ${part.toolName}] ${level === SessionTranscript.WHOLE ? input : this.clipped(input)}`);
      }

      if (part.type === "tool-result") lines.push(`[result ${part.toolName}] ${this.result(part.output, level)}`);
    }

    return lines;
  }

  private result(output: ToolResultPart["output"], level: number): string {
    const value: unknown = "value" in output ? output.value : undefined;

    if (level === SessionTranscript.BARE) return `(left out, ${sentChars(value)} characters)`;

    const text = typeof value === "string" ? value : (JSON.stringify(value) ?? "");

    return level === SessionTranscript.WHOLE ? text : this.clipped(text);
  }

  /** `text` with its middle taken out when it is longer than `max`, never split inside a surrogate pair. */
  private clipped(text: string, max = SessionTranscript.CLIP_CHARS): string {
    if (text.length <= max) return text;

    const note = `…[${text.length - max} characters cut]…`;
    let head = Math.ceil(max / 2);
    let tail = text.length - Math.floor(max / 2);

    if (this.highSurrogate(text.charCodeAt(head - 1))) head--;
    if (this.lowSurrogate(text.charCodeAt(tail))) tail++;

    return `${text.slice(0, head)}${note}${text.slice(tail)}`;
  }

  private highSurrogate(code: number): boolean {
    return code >= 0xd800 && code <= 0xdbff;
  }

  private lowSurrogate(code: number): boolean {
    return code >= 0xdc00 && code <= 0xdfff;
  }
}
