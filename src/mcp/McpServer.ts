import { OnStop } from "@asenajs/ioc";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { defineCapability } from "../capability/capability-utils.ts";
import { errorMessage } from "../harness-kit-utils.ts";
import type { SkillSource } from "../skill/types/skill.ts";
import { ToolError } from "../tool/ToolError.ts";
import { defineTool } from "../tool/tool-utils.ts";
import type { ToolClass, ToolJsonSchema } from "../tool/types/tool.ts";
import { McpSkillSource } from "./McpSkillSource.ts";
import { mcpOutput, mcpToolName } from "./mcp-utils.ts";
import { StartupOutput } from "./StartupOutput.ts";
import type { ListedMcpTool, McpContentBlock, McpServerOptions, SkippedMcpTool } from "./types/mcp.ts";

/**
 * One MCP server as kit tools and a skill source. `connect` starts it and reads its tool list. Each tool of `tools`
 * needs the permission `mcp:<name>`; `call` itself checks no permission, so a caller that uses it directly gates it.
 */
export class McpServer {
  /** The time a start and a call get when the options give none: 30 seconds. */
  public static readonly TIMEOUT_MS = 30_000;

  private static readonly NAME = /^[a-z][a-z0-9-]{0,31}$/;

  private static readonly ERROR_TAIL_CHARS = 2000;

  public readonly name: string;
  public readonly permission: string;
  private readonly options: McpServerOptions;
  private readonly timeoutMs: number;
  private client: Client | undefined;
  private made: readonly ToolClass[] | undefined;
  private byName = new Map<string, ToolClass>();
  private listing: readonly ListedMcpTool[] = [];
  private left: readonly SkippedMcpTool[] = [];
  private running = false;
  private closed = false;

  public constructor(options: McpServerOptions) {
    const { name, timeoutMs = McpServer.TIMEOUT_MS } = options;

    if (typeof name !== "string" || !McpServer.NAME.test(name)) {
      throw new Error(
        `the MCP server name ${JSON.stringify(name)} is not a lowercase word of at most 32 letters, digits and hyphens, like jira`,
      );
    }

    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new RangeError(`the time limit of the MCP server ${name} is over 0 ms, not ${timeoutMs} ms`);
    }

    if ("url" in options.transport && "command" in options.transport) {
      throw new Error(`the MCP server ${name} has a command and a url; a transport is one of the two`);
    }

    this.name = name;
    this.permission = `mcp:${name}`;
    this.options = options;
    this.timeoutMs = timeoutMs;
  }

  /**
   * The server's tools as tool classes, for `@Harness({ tools })` or the `tools` of one run; read before `connect`
   * has ended, it throws. A server whose tools only runs get is closed by its caller with `close`.
   */
  public get tools(): readonly ToolClass[] {
    if (this.made === undefined) throw new Error(`the MCP server ${this.name} is not connected; await connect() first`);

    return this.made;
  }

  /** The tools as the server lists them, in its order, for a program that calls a tool by name; read before `connect` has ended, it throws. */
  public get listed(): readonly ListedMcpTool[] {
    if (this.made === undefined) throw new Error(`the MCP server ${this.name} is not connected; await connect() first`);

    return this.listing;
  }

  /**
   * The tool class of the tool the server lists as `name`, such as a run's `tools` take; a name the server does not
   * list or a tool in `skipped` throws. Read before `connect` has ended, it throws.
   */
  public tool(name: string): ToolClass {
    if (this.made === undefined) throw new Error(`the MCP server ${this.name} is not connected; await connect() first`);

    const made = this.byName.get(name);

    if (made !== undefined) return made;

    const left = this.left.find((skipped) => skipped.tool === name);

    if (left !== undefined) throw new Error(`the MCP server ${this.name} offers no tool ${name}: ${left.reason}`);

    throw new Error(`the MCP server ${this.name} lists no tool ${name}`);
  }

  /** The tools the server lists that the kit cannot offer, each with its reason. */
  public get skipped(): readonly SkippedMcpTool[] {
    return this.left;
  }

  /** Starts the server and reads its tools, both within the time limit. A server that does not start throws an error that names it. */
  public async connect(): Promise<void> {
    if (this.closed) {
      throw new Error(`the MCP server ${this.name} was closed; build a new McpServer to connect again`);
    }

    if (this.client !== undefined) throw new Error(`the MCP server ${this.name} is already connected`);

    const client = new Client({ name: "harness-kit", version: "0.0.0" });
    const said = new StartupOutput(McpServer.ERROR_TAIL_CHARS);
    const until = Date.now() + this.timeoutMs;
    const left = (): number => Math.max(1, until - Date.now());

    this.client = client;

    try {
      await client.connect(this.transport(said), { timeout: left() });

      const listed: ListedMcpTool[] = [];
      let cursor: string | undefined;

      if (client.getServerCapabilities()?.tools !== undefined) {
        do {
          const page = await client.listTools(cursor === undefined ? undefined : { cursor }, { timeout: left() });

          listed.push(...page.tools);
          cursor = page.nextCursor;
        } while (cursor !== undefined);
      }

      if (this.closed) throw new Error("it was closed while it started");

      client.onclose = (): void => {
        this.running = false;
      };

      this.define(listed);
      this.running = true;
      said.end();
    } catch (error) {
      this.running = false;
      this.client = undefined;

      await client.close().catch((closing: unknown) => {
        said.add(`\nthe connection could not be closed: ${errorMessage(closing)}`);
      });

      const tail = said.end();

      throw new Error(
        `the MCP server ${this.name} did not start: ${errorMessage(error)}${tail === "" ? "" : `\n${tail}`}`,
      );
    }
  }

  /**
   * The server's skills as a `SkillSource` whose `origin` is the server's name, for a `SkillLibrary`. A server without
   * the Skills extension lists none. Read before `connect` has ended, it throws.
   */
  public skillSource(): SkillSource {
    const { client } = this;

    if (client === undefined || this.made === undefined) {
      throw new Error(`the MCP server ${this.name} is not connected; await connect() first`);
    }

    return new McpSkillSource(this.name, client, this.timeoutMs, () => this.running);
  }

  /** Calls the server's tool `tool` and checks no permission: the kit's tools gate it, a direct caller must. What goes wrong is a `ToolError`. */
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

    if (result.isError === true) {
      const text = typeof output === "string" ? output : JSON.stringify(output);

      throw new ToolError(
        text.trim() === "" ? `the MCP server ${this.name} failed the call of ${tool} without a message` : text,
      );
    }

    if (result.structuredContent === undefined) return output;

    return typeof output === "string"
      ? result.structuredContent
      : { structuredContent: result.structuredContent, content: output };
  }

  /** Ends the connection, and with it a server the kit started as a program. A closed server does not connect again. */
  public async close(): Promise<void> {
    this.running = false;
    this.closed = true;

    await this.client?.close();
  }

  private transport(said: StartupOutput): StdioClientTransport | StreamableHTTPClientTransport {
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

    started.stderr?.on("data", (chunk: Uint8Array) => said.take(chunk));

    return started;
  }

  private define(listed: readonly ListedMcpTool[]): void {
    const server = defineCapability<McpServer>({
      name: `mcp-${this.name}`,
      description: `The MCP server ${this.name}.`,
      permission: this.permission,
      create: () => this,
    });

    OnStop()(server.prototype, "close");

    const names = new Map<string, string>();
    const made: ToolClass[] = [];
    const byName = new Map<string, ToolClass>();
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
        const defined = defineTool({
          name,
          description: tool.description ?? `The tool ${tool.name} of the MCP server ${this.name}.`,
          inputJsonSchema: tool.inputSchema as ToolJsonSchema,
          uses: { server },
          execute: (input, { uses, signal }) => uses.server.call(tool.name, input, signal),
        });

        made.push(defined);
        byName.set(tool.name, defined);
      } catch (error) {
        left.push({ tool: tool.name, reason: errorMessage(error) });
      }
    }

    this.made = made;
    this.byName = byName;
    this.left = left;

    this.listing = listed.map((tool) => ({
      name: tool.name,
      ...(tool.description === undefined ? {} : { description: tool.description }),
      inputSchema: tool.inputSchema,
    }));
  }
}
