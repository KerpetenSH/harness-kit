import { z } from "zod";

/** The key a note is kept under: a short name the model chooses. */
export const noteKey = z.string().min(1).max(80);

export const listNotesInput = z.object({});

export const removeNoteInput = z.object({ key: noteKey });
