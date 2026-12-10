import type { ToolClass } from "../../src/index.ts";

/** The tools of the MCP servers a test connected before its harness's tool list is first read. */
export class McpTools {
  public static readonly listed: ToolClass[] = [];
}
