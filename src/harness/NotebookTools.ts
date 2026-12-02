import { z } from "zod";
import { ToolError } from "../tool/ToolError.ts";
import type { ToolOutcome, ToolSpec } from "../tool/types/tool.ts";
import { Notebook } from "./Notebook.ts";
import { listNotesInput, noteKey, removeNoteInput } from "./schemas/notebook-schema.ts";
import type { NoteInput } from "./types/harness.ts";

/**
 * The three tools of one notebook, as a harness run offers them to the model and runs their calls. An input that does
 * not fit, a note outside the notebook's `entry` among them, and a `ToolError` of the notebook are the call's error.
 */
export class NotebookTools<Note> {
  public readonly notebook: Notebook<Note>;
  public readonly specs: readonly ToolSpec[];
  private readonly writeInput: z.ZodType<NoteInput<Note>>;

  public constructor(notebook: Notebook<Note>) {
    this.notebook = notebook;
    this.writeInput = z.object({ key: noteKey, value: notebook.entry });

    const room =
      notebook.capacity === undefined
        ? ""
        : ` The notebook takes ${notebook.capacity === 1 ? "one note" : `${notebook.capacity} notes`}, and your work ends when it is full.`;

    this.specs = [
      {
        name: Notebook.WRITE,
        description: `Write a note in your notebook under a short key of your choice. A note is ${notebook.holds}. Only what is in the notebook counts. A key that already holds a note gets the new one in its place.${room}`,
        input: this.writeInput,
        uses: [],
      },
      {
        name: Notebook.LIST,
        description: "List the keys of the notes in your notebook.",
        input: listNotesInput,
        uses: [],
      },
      {
        name: Notebook.REMOVE,
        description: "Take a note out of your notebook by its key, for example when a later tool result disproves it.",
        input: removeNoteInput,
        uses: [],
      },
    ];
  }

  public has(name: string): boolean {
    return this.specs.some((spec) => spec.name === name);
  }

  public call(name: string, raw: unknown): ToolOutcome {
    try {
      return { ok: true, output: this.run(name, raw) };
    } catch (error) {
      if (error instanceof ToolError) return { ok: false, error: error.message };

      throw error;
    }
  }

  private run(name: string, raw: unknown): string {
    if (name === Notebook.WRITE) {
      const input = this.parsed(name, this.writeInput, raw);

      return this.notebook.write(input.key, input.value);
    }

    if (name === Notebook.LIST) {
      this.parsed(name, listNotesInput, raw);

      return this.notebook.list();
    }

    if (name === Notebook.REMOVE) return this.notebook.remove(this.parsed(name, removeNoteInput, raw).key);

    throw new ToolError(`unknown tool ${JSON.stringify(name)}`);
  }

  private parsed<T>(name: string, schema: z.ZodType<T>, raw: unknown): T {
    const parsed = schema.safeParse(raw);

    if (!parsed.success) throw new ToolError(`invalid input for ${name}: ${z.prettifyError(parsed.error)}`);

    return parsed.data;
  }
}
