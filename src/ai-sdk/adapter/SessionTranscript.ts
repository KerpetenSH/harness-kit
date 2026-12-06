import type { ModelMessage, ToolResultPart } from "ai";
import { sentChars } from "../../harness-kit-utils.ts";
import type { TranscriptUnit } from "./types/adapter.ts";

/**
 * The messages of a session as plain text. A step is a reply of the model with the results of the tools it called;
 * a user message stands alone. Steps and older user messages lose detail across four levels: whole, clipped, bare,
 * and omitted. The newest step and the latest user message stay until the end and are clipped if still over `maxChars`.
 */
export class SessionTranscript {
  /** The characters kept of a cut tool result or tool input: half from its start and half from its end. */
  public static readonly CLIP_CHARS = 2_000;

  private static readonly MIN_CLIP_FLOOR = 250;

  private static readonly WHOLE = 0;

  private static readonly CLIPPED = 1;

  private static readonly BARE = 2;

  private static readonly OMITTED = 3;

  private static readonly SEPARATOR = "\n\n";

  private readonly units: readonly TranscriptUnit[];

  public constructor(messages: readonly ModelMessage[]) {
    this.units = this.grouped(messages);
  }

  /** Total length in characters when every unit is rendered whole. */
  public get wholeLength(): number {
    return this.length(this.units.map(() => SessionTranscript.WHOLE));
  }

  /**
   * The whole transcript, shortened until it has at most `maxChars` characters: oldest steps lose detail first,
   * followed by older user messages, and finally the newest step is clipped in its middle if still over budget.
   */
  public fitted(maxChars: number): string {
    const levels = this.units.map(() => SessionTranscript.WHOLE);
    const newest = this.units.findLastIndex((unit) => unit.step);
    const lastUser = this.units.findLastIndex((unit) => !unit.step);
    let total = this.length(levels);

    for (const level of [SessionTranscript.CLIPPED, SessionTranscript.BARE, SessionTranscript.OMITTED]) {
      for (const [index, unit] of this.units.entries()) {
        if (total <= maxChars) break;
        if (!unit.step || (level === SessionTranscript.OMITTED && index === newest)) continue;

        const current = levels[index] as number;

        if (
          level !== SessionTranscript.OMITTED &&
          (unit.renders[level] as string).length >= (unit.renders[current] as string).length
        ) {
          continue;
        }

        levels[index] = level;
        total = this.length(levels);
      }

      for (const [index, unit] of this.units.entries()) {
        if (total <= maxChars) break;
        if (unit.step) continue;
        if (index === lastUser && level !== SessionTranscript.CLIPPED) continue;

        const current = levels[index] as number;

        if (
          level !== SessionTranscript.OMITTED &&
          (unit.renders[level] as string).length >= (unit.renders[current] as string).length
        ) {
          continue;
        }

        levels[index] = level;
        total = this.length(levels);
      }
    }

    const omittedSteps = this.units.filter(
      (unit, index) => unit.step && levels[index] === SessionTranscript.OMITTED,
    ).length;

    const omittedUsers = this.units.filter(
      (unit, index) => !unit.step && levels[index] === SessionTranscript.OMITTED,
    ).length;

    const note = this.omittedNote(omittedSteps, omittedUsers);
    const noteSize = note.length === 0 ? 0 : (note[0] as string).length + SessionTranscript.SEPARATOR.length;
    const texts = this.units.flatMap((unit, index) => this.rendered(unit, levels[index] as number));

    if (total + noteSize > maxChars && texts.length > 0) {
      const last = texts.at(-1) as string;

      if (maxChars >= SessionTranscript.MIN_CLIP_FLOOR || last.length > SessionTranscript.MIN_CLIP_FLOOR) {
        const budget = Math.max(
          maxChars >= SessionTranscript.MIN_CLIP_FLOOR ? 0 : SessionTranscript.MIN_CLIP_FLOOR,
          maxChars - noteSize,
        );

        const kept = this.clipLast(texts, budget);

        return [...note, ...kept].join(SessionTranscript.SEPARATOR);
      }
    }

    return [...note, ...texts].join(SessionTranscript.SEPARATOR);
  }

  private omittedNote(steps: number, users: number): string[] {
    if (steps === 0 && users === 0) return [];

    const parts: string[] = [];

    if (steps > 0) parts.push(`${steps} older ${steps === 1 ? "step" : "steps"}`);
    if (users > 0) parts.push(`${users} older ${users === 1 ? "message" : "messages"}`);

    return [`[${parts.join(", ")} left out]`];
  }

  private clipLast(texts: readonly string[], budget: number): string[] {
    if (texts.length === 0) return [];

    const prefix = texts.slice(0, -1);
    const prefixChars = prefix.reduce((sum, item) => sum + item.length + SessionTranscript.SEPARATOR.length, 0);
    const roomForLast = Math.max(0, budget - prefixChars);
    const last = texts.at(-1) as string;

    if (last.length <= roomForLast) return [...texts];

    if (roomForLast > 0 && (roomForLast >= SessionTranscript.MIN_CLIP_FLOOR || prefix.length === 0)) {
      return [...prefix, this.clipped(last, roomForLast)];
    }

    if (prefix.length > 0) {
      const onlyLast = this.clipped(last, Math.max(0, budget));

      return [onlyLast];
    }

    return [this.clipped(last, 0)];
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

      if (step) {
        return {
          step: true,
          renders: [whole, this.text(group, SessionTranscript.CLIPPED), this.text(group, SessionTranscript.BARE)],
        };
      }

      const clipped = `[user] ${this.clipped(whole.slice("[user] ".length))}`;
      const bare = `[user] (earlier message left out, ${whole.length} characters)`;

      return { step: false, renders: [whole, clipped, bare] };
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
