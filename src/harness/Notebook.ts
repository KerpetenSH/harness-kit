import type { z } from "zod";
import { ToolError } from "../tool/ToolError.ts";
import type { NotebookOptions } from "./types/harness.ts";

/**
 * Where the model of one harness run keeps what it has worked out, note by note under a key, instead of carrying it
 * in its replies. The harness builds a notebook, gives it to `HarnessBase.runWithNotes` and reads it when that
 * returns: the notes are the run's answer. Every note fits `entry`, so reading them needs no further call to the model.
 *
 * The model reaches the notebook with three tools under fixed names, which the kit adds to the harness's own:
 * `write_note` writes a note under a key and replaces the note that key already holds, `list_notes` lists the keys,
 * and `remove_note` takes a note out.
 *
 * A notebook with a `capacity` takes no more keys than that, and the run ends after the model step that filled it: a
 * notebook for one verdict has the capacity 1. One notebook belongs to one run, so build a new one for every run.
 */
export class Notebook<Note> {
  public static readonly WRITE = "write_note";

  public static readonly LIST = "list_notes";

  public static readonly REMOVE = "remove_note";

  public readonly entry: z.ZodType<Note>;
  public readonly holds: string;
  public readonly capacity: number | undefined;
  private readonly label: ((note: Note) => string) | undefined;
  private readonly notes = new Map<string, Note>();

  public constructor(options: NotebookOptions<Note>) {
    if (options.capacity !== undefined && (!Number.isInteger(options.capacity) || options.capacity < 1)) {
      throw new Error(`a notebook's capacity is a whole number from 1 up, not ${options.capacity}`);
    }

    this.entry = options.entry;
    this.holds = options.holds;
    this.capacity = options.capacity;
    this.label = options.label;
  }

  public get size(): number {
    return this.notes.size;
  }

  /** Whether the notebook holds as many notes as its capacity allows. A notebook without a capacity is never full. */
  public get full(): boolean {
    return this.capacity !== undefined && this.notes.size >= this.capacity;
  }

  public has(key: string): boolean {
    return this.notes.has(key);
  }

  public get(key: string): Note | undefined {
    return this.notes.get(key);
  }

  /** The keys, in the order their first note was written. */
  public keys(): string[] {
    return [...this.notes.keys()];
  }

  /** The notes, in the order of `keys()`. */
  public values(): Note[] {
    return [...this.notes.values()];
  }

  /** Writes `note` under `key`, in the place of the note the key already holds. Gives the text the model reads. */
  public write(key: string, note: Note): string {
    const replaced = this.notes.has(key);

    if (!replaced && this.full) {
      throw new ToolError(
        `the notebook is full: it holds ${this.notes.size} of ${this.capacity}; write under a key it has, or remove a note first`,
      );
    }

    this.notes.set(key, note);

    return `note ${JSON.stringify(key)} ${replaced ? "replaced" : "written"}; the notebook holds ${this.notes.size}`;
  }

  /** Takes the note under `key` out. Gives the text the model reads. */
  public remove(key: string): string {
    if (!this.notes.delete(key)) throw new ToolError(`no note has the key ${JSON.stringify(key)}`);

    return `note ${JSON.stringify(key)} removed; the notebook holds ${this.notes.size}`;
  }

  /** The keys as the model reads them, one a line, each with its note's label when the notebook has one. */
  public list(): string {
    if (this.notes.size === 0) return "the notebook is empty";

    return [...this.notes.entries()]
      .map(([key, note]) => (this.label === undefined ? key : `${key}: ${this.label(note)}`))
      .join("\n");
  }
}
