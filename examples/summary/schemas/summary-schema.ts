import { z } from "zod";

export const readFileInput = z.strictObject({});

export const summaryOutput = z.strictObject({ summary: z.string() });
