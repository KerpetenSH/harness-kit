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

/** The path of a skill from the URI of its `SKILL.md`, `skill://<path>/SKILL.md`, its parts decoded; else `undefined`. */
export function mcpSkillPath(uri: string): string | undefined {
  const href = mcpHref(uri);

  if (href === undefined || !href.startsWith("skill://") || !href.endsWith("/SKILL.md")) return undefined;

  return mcpDecodedPath(href.slice("skill://".length, -"/SKILL.md".length));
}

/** The path of the file `uri` from the folder of the skill whose `SKILL.md` is `manifest`, its parts decoded; else `undefined`. */
export function mcpSkillFile(manifest: string, uri: string): string | undefined {
  const root = mcpHref(manifest)?.slice(0, -"SKILL.md".length);
  const href = mcpHref(uri);

  if (root === undefined || href === undefined || !href.startsWith(root)) return undefined;

  return mcpDecodedPath(href.slice(root.length));
}

/** `uri` as a message may show it: without user info, query and fragment, which can hold a secret. */
export function mcpShownUri(uri: string): string {
  if (!URL.canParse(uri)) return "a URI that cannot be read";

  const url = new URL(uri);

  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";

  return url.href;
}

function mcpHref(uri: string): string | undefined {
  if (!URL.canParse(uri)) return undefined;

  const url = new URL(uri);

  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return undefined;

  return url.href;
}

function mcpDecodedPath(path: string): string | undefined {
  const parts: string[] = [];

  for (const part of path.split("/")) {
    let decoded: string;

    try {
      decoded = decodeURIComponent(part);
    } catch {
      return undefined;
    }

    if (decoded === "" || decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\0")) {
      return undefined;
    }

    parts.push(decoded);
  }

  return parts.join("/");
}
