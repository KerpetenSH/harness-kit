/** An MCP server the kit starts as a program and talks to over its standard input and output. */
export interface McpStdioTransport {
  readonly command: string;
  readonly args?: readonly string[];
  /** The program's environment; left out, the few variables the MCP client passes on by default, such as `PATH`. */
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
}

/** An MCP server that is reached over HTTP; `headers` go with every request, as a token does. */
export interface McpHttpTransport {
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export type McpTransport = McpStdioTransport | McpHttpTransport;

/**
 * What an `McpServer` is built with. `name` is a lowercase word of at most 32 characters. A tool is named
 * `<name>_<tool>`, cut at 64 characters, with `_` for each character a tool name cannot hold. `timeoutMs` is 30 s if left out.
 */
export interface McpServerOptions {
  readonly name: string;
  readonly transport: McpTransport;
  readonly timeoutMs?: number;
}

/** A tool an MCP server lists that the kit cannot offer, with the reason a person reads. */
export interface SkippedMcpTool {
  readonly tool: string;
  readonly reason: string;
}

/** One block of an MCP tool result; a text block has `type: "text"` and its `text`. */
export interface McpContentBlock {
  readonly type: string;
  readonly text?: string;
}

/** One tool as an MCP server lists it. */
export interface ListedMcpTool {
  readonly name: string;
  readonly description?: string | undefined;
  readonly inputSchema: unknown;
}
