import type { ToolClass } from "../../src/index.ts";

/** The tools a test adds before a harness's tool list is first read, as a plugin loader does, and each read of it. */
export class StartupTools {
  public static readonly added: ToolClass[] = [];

  public static readonly reads: string[] = [];
}
