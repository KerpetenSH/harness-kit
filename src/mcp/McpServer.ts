import { OnStop } from "@asenajs/ioc";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { defineCapability } from "../capability/capability-utils.ts";
import { errorMessage } from "../harness-kit-utils.ts";
import { ToolError } from "../tool/ToolError.ts";
import { defineTool } from "../tool/tool-utils.ts";
import type { ToolClass, ToolJsonSchema } from "../tool/types/tool.ts";
import { mcpOutput, mcpToolName } from "./mcp-utils.ts";
import type { McpContentBlock, McpServerOptions, SkippedMcpTool } from "./types/mcp.ts";

/**
 * One MCP server as kit tools. `connect` starts it and reads its tool list; `tools` go into a harness, and each call
 * needs the permission `mcp:<name>`. A call that fails, times out or finds the server gone is a tool error.
 */
export class McpServer {
  /** The time a start and a call get when the options give none: 30 seconds. */
  public static readonly TIMEOUT_MS = 30_000;

  private static readonly NAME = /^[a-z][a-z0-9-]*$/;

  private static readonly ERROR_TAIL_CHARS = 2000;

  public readonly name: string;
  public readonly permission: string;
  private readonly options: McpServerOptions;
  private readonly timeoutMs: number;
  private client: Client | undefined;
  private made: readonly ToolClass[] | undefined;
  private left: readonly SkippedMcpTool[] = [];
  private running = false;

  public constructor(options: McpServerOptions) {
    const { name, timeoutMs = McpServer.TIMEOUT_MS } = options;

    if (typeof name !== "string" || !McpServer.NAME.test(name)) {
      throw new Error(
        `the MCP server name ${JSON.stringify(name)} is not a lowercase word of letters, digits and hyphens, like jira`,
      );
    }

    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new RangeError(`the time limit of the MCP server ${name} is over 0 ms, not ${timeoutMs} ms`);
    }

    this.name = name;
    this.permission = `mcp:${name}`;
    this.options = options;
    this.timeoutMs = timeoutMs;
  }

  /** The server's tools as tool classes, for `@Harness({ tools })`; read before `connect` has ended, it throws. */
  public get tools(): readonly ToolClass[] {
    if (this.made === undefined) throw new Error(`the MCP server ${this.name} is not connected; await connect() first`);

    return this.made;
  }

  /** The tools the server lists that the kit cannot offer, each with its reason. */
  public get skipped(): readonly SkippedMcpTool[] {
    return this.left;
  }

  /** Starts the server and reads its tools. A server that does not start throws an error that names it. */
  public async connect(): Promise<void> {
    if (this.client !== undefined) throw new Error(`the MCP server ${this.name} is already connected`);

    const client = new Client({ name: "harness-kit", version: "0.0.0" });
    const stderr: string[] = [];

    this.client = client;

    try {
      await client.connect(this.transport(stderr), { timeout: this.timeoutMs });

      const listed = await client.listTools(undefined, { timeout: this.timeoutMs });

      this.running = true;

      client.onclose = (): void => {
        this.running = false;
      };

      this.define(listed.tools);
    } catch (error) {
      this.running = false;
      this.client = undefined;

      await client.close().catch((closing: unknown) => {
        stderr.push(`\nthe connection could not be closed: ${errorMessage(closing)}`);
      });

      const said = stderr.join("").trim().slice(-McpServer.ERROR_TAIL_CHARS);

      throw new Error(
        `the MCP server ${this.name} did not start: ${errorMessage(error)}${said === "" ? "" : `\n${said}`}`,
      );
    }
  }

  /** Calls the server's tool `tool`; the kit's tools do it. What goes wrong is a `ToolError` the model reads. */
  public async call(tool: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    const { client } = this;

    if (client === undefined || !this.running) throw new ToolError(`the MCP server ${this.name} is not running`);

    let result: Awaited<ReturnType<Client["callTool"]>>;

    try {
      result = await client.callTool(
        { name: tool, arguments: (input ?? {}) as Record<string, unknown> },
        { signal, timeout: this.timeoutMs },
      );
    } catch (error) {
      throw new ToolError(`the MCP server ${this.name} failed the call of ${tool}: ${errorMessage(error)}`);
    }

    const output = mcpOutput(result.content as readonly McpContentBlock[]);

    if (result.isError === true) throw new ToolError(typeof output === "string" ? output : JSON.stringify(output));

    return result.structuredContent ?? output;
  }

  /** Ends the connection, and with it a server the kit started as a program. Closing twice does nothing more. */
  public async close(): Promise<void> {
    this.running = false;

    await this.client?.close();
  }

  private transport(stderr: string[]): StdioClientTransport | StreamableHTTPClientTransport {
    const { transport } = this.options;

    if ("url" in transport) {
      return new StreamableHTTPClientTransport(new URL(transport.url), {
        requestInit: { headers: { ...transport.headers } },
      });
    }

    const started = new StdioClientTransport({
      command: transport.command,
      args: [...(transport.args ?? [])],
      stderr: "pipe",
      ...(transport.env === undefined ? {} : { env: { ...transport.env } }),
      ...(transport.cwd === undefined ? {} : { cwd: transport.cwd }),
    });

    started.stderr?.on("data", (chunk: Uint8Array) => {
      stderr.push(new TextDecoder().decode(chunk));
    });

    return started;
  }

  private define(listed: Awaited<ReturnType<Client["listTools"]>>["tools"]): void {
    const server = defineCapability<McpServer>({
      name: `mcp-${this.name}`,
      description: `The MCP server ${this.name}.`,
      permission: this.permission,
      create: () => this,
    });

    OnStop()(server.prototype, "close");

    const names = new Map<string, string>();
    const made: ToolClass[] = [];
    const left: SkippedMcpTool[] = [];

    for (const tool of listed) {
      const name = mcpToolName(this.name, tool.name);
      const first = names.get(name);

      if (first !== undefined) {
        throw new Error(
          `two tools become ${name}: ${JSON.stringify(first)} and ${JSON.stringify(tool.name)}; a tool name is unique`,
        );
      }

      names.set(name, tool.name);

      try {
        made.push(
          defineTool({
            name,
            description: tool.description ?? `The tool ${tool.name} of the MCP server ${this.name}.`,
            inputJsonSchema: tool.inputSchema as ToolJsonSchema,
            uses: { server },
            execute: (input, { uses, signal }) => uses.server.call(tool.name, input, signal),
          }),
        );
      } catch (error) {
        left.push({ tool: tool.name, reason: errorMessage(error) });
      }
    }

    this.made = made;
    this.left = left;
  }
}
