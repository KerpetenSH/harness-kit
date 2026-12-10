import { modelMessageSchema } from "ai";
import { z } from "zod";

export const recordedSession = z.object({
  messages: z.array(modelMessageSchema).min(1),
  stableEnd: z.number().int().min(0),
  activeBackground: z.number().int().min(0).optional(),
});
