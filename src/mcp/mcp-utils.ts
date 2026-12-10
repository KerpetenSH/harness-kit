import type { McpContentBlock } from "./types/mcp.ts";

/** The kit name of an MCP tool: `<server>_<tool>`, with every character a tool name cannot hold made `_`, at most 64. */
export function mcpToolName(server: string, tool: string): string {
  return `${server}_${tool}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
}

/** What a model is sent for an MCP result: the text of its blocks, or the blocks as they are when one is no text. */
export function mcpOutput(content: readonly McpContentBlock[]): unknown {
  const texts = content.map((block) => (block.type === "text" ? block.text : undefined));

  return texts.every((text) => text !== undefined) ? texts.join("\n") : content;
}
