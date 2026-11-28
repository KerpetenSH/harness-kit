import { z } from "zod";

export const readFileInput = z.strictObject({ path: z.string() });

export const summaryOutput = z.strictObject({ summary: z.string() });
