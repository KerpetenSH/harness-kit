import type { z } from "zod";
import { offTheClock, Tool } from "../../src/index.ts";
import { askInput } from "../schemas/fake-schema.ts";

@Tool({ name: "asking", description: "Asks a person and waits for the answer.", input: askInput })
export class AskingTool {
  public async execute(input: z.infer<typeof askInput>): Promise<unknown> {
    const approved = await offTheClock(async () => {
      await Bun.sleep(input.waitMs);

      return true;
    });

    return { approved };
  }
}
