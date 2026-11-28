import type { z } from "zod";
import { Tool, Use } from "../../src/index.ts";
import { Marker } from "../capability/Marker.ts";
import { lateInput } from "../schemas/fake-schema.ts";

/**
 * Ends after `waitMs` with a result, or with an error when `fail` is set; without `waitMs` it never ends. `ended` holds
 * how each call ended and the marker it read then, such as `done:7`.
 */
@Tool({ name: "late", description: "Ends after a wait, or never.", input: lateInput })
export class LateTool {
  public static readonly ended: string[] = [];

  @Use(Marker)
  private readonly marker!: Marker;

  public async execute(input: z.infer<typeof lateInput>): Promise<unknown> {
    if (input.waitMs === undefined) return new Promise<never>(() => {});

    await Bun.sleep(input.waitMs);

    LateTool.ended.push(`${input.fail === true ? "failed" : "done"}:${this.marker.id}`);

    if (input.fail === true) throw new Error("the late tool failed");

    return { waited: input.waitMs };
  }
}
