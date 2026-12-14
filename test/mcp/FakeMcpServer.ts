import { FakeSkillCatalog } from "./FakeSkillCatalog.ts";

/**
 * An MCP server over standard input and output, for tests. `mode` is `plain`, `clash` (two tools of one kit name),
 * `paged` (tools over two pages), `broken` (ends at once), `silent` (never answers) or a mode of `FakeSkillCatalog`.
 */
export class FakeMcpServer {
  private static readonly TEXT = { type: "object", properties: { text: { type: "string" } }, required: ["text"] };

  private static readonly NOTHING = { type: "object", properties: {} };

  private readonly mode: string;
  private readonly cancelled: unknown[] = [];
  private readonly skills: FakeSkillCatalog;
  private client: unknown;

  public constructor(mode: string) {
    this.mode = mode;
    this.skills = new FakeSkillCatalog(mode);
  }

  public async serve(): Promise<void> {
    if (this.mode === "broken") {
      console.error("no license for this server");
      process.exit(3);
    }

    const decoder = new TextDecoder();
    let buffer = "";

    for await (const chunk of Bun.stdin.stream()) {
      buffer += decoder.decode(chunk, { stream: true });

      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end).trim();

        buffer = buffer.slice(end + 1);

        if (line !== "" && this.mode !== "silent") this.take(JSON.parse(line));
      }
    }
  }

  private take(message: { id?: unknown; method?: string; params?: Record<string, unknown> }): void {
    const { id, method, params = {} } = message;

    if (method === "initialize") {
      this.client = params.clientInfo;

      this.answer(id, {
        protocolVersion: params.protocolVersion,
        capabilities: this.capabilities(),
        serverInfo: { name: "fake", version: "1.0.0" },
      });
    } else if (method === "notifications/cancelled") this.cancelled.push(params.requestId);
    else if (method === "skills/list") this.listSkills(id, params.cursor);
    else if (method === "resources/read") this.readResource(id, String(params.uri));
    else if (method === "tools/list" && this.mode !== "skills-only") this.answer(id, this.page(params.cursor));
    else if (method === "tools/call")
      this.call(id, String(params.name), (params.arguments ?? {}) as Record<string, unknown>);
    else if (id !== undefined) this.write({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
  }

  private capabilities(): unknown {
    const tools = this.mode === "skills-only" ? {} : { tools: {} };

    if (!this.skills.declared) return tools;

    return { ...tools, resources: {}, extensions: { [FakeSkillCatalog.EXTENSION]: {} } };
  }

  private listSkills(id: unknown, cursor: unknown): void {
    const page = this.skills.page(cursor);

    if (page === undefined) {
      this.write({ jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown cursor: ${String(cursor)}` } });
    } else if (this.mode === "skills-slow") setTimeout(() => this.answer(id, page), 1500);
    else this.answer(id, page);
  }

  private readResource(id: unknown, uri: string): void {
    const result = this.skills.read(uri);

    if (result === undefined) {
      this.write({ jsonrpc: "2.0", id, error: { code: -32002, message: `Resource not found: ${uri}` } });
    } else this.answer(id, result);
  }

  private page(cursor: unknown): unknown {
    const tools = this.tools();

    if (this.mode !== "paged") return { tools };

    return cursor === undefined ? { tools: tools.slice(0, 1), nextCursor: "rest" } : { tools: tools.slice(1, 3) };
  }

  private tools(): unknown[] {
    const named = (name: string, description: string, inputSchema: unknown = FakeMcpServer.NOTHING): unknown => ({
      name,
      description,
      inputSchema,
    });

    if (this.mode === "clash") return [named("a.b", "First."), named("a b", "Second.")];

    return [
      named("echo", "Says the text back.", FakeMcpServer.TEXT),
      named("sum", "Adds two numbers.", {
        type: "object",
        properties: { a: { type: "number" }, b: { type: "number" } },
        required: ["a", "b"],
      }),
      named("fail", "Always fails."),
      named("picture", "Gives an image."),
      named("slow", "Answers after a while.", {
        type: "object",
        properties: { ms: { type: "number" } },
        required: ["ms"],
      }),
      named("mixed", "Gives data and an image."),
      named("mute", "Fails without a word."),
      named("crash", "Ends the server without an answer."),
      named("state", "Tells the server's process id, its client and the calls that were cancelled."),
      named("read.file", "Has a name a model cannot call."),
      named("weird", "Has an input schema that cannot be read.", {
        type: "object",
        properties: { where: { $ref: "#/nowhere" } },
      }),
      { name: "bare", inputSchema: FakeMcpServer.NOTHING },
    ];
  }

  private call(id: unknown, name: string, input: Record<string, unknown>): void {
    const text = (value: string): unknown => ({ content: [{ type: "text", text: value }] });

    if (name === "echo") this.answer(id, text(`you said ${String(input.text)}`));
    else if (name === "sum") {
      const total = Number(input.a) + Number(input.b);

      this.answer(id, { content: [{ type: "text", text: String(total) }], structuredContent: { total } });
    } else if (name === "fail") this.answer(id, { ...(text("it broke") as object), isError: true });
    else if (name === "picture") {
      this.answer(id, { content: [{ type: "image", data: "aGk=", mimeType: "image/png" }] });
    } else if (name === "mixed") {
      this.answer(id, {
        content: [{ type: "image", data: "aGk=", mimeType: "image/png" }],
        structuredContent: { n: 1 },
      });
    } else if (name === "mute") this.answer(id, { content: [], isError: true });
    else if (name === "slow") setTimeout(() => this.answer(id, text("at last")), Number(input.ms));
    else if (name === "crash") process.exit(1);
    else if (name === "state") {
      this.answer(id, {
        content: [{ type: "text", text: "state" }],
        structuredContent: {
          pid: process.pid,
          client: this.client,
          cancelled: this.cancelled,
          cwd: process.cwd(),
          flag: process.env.KIT_FAKE_FLAG ?? null,
        },
      });
    } else this.answer(id, text(`${name} ran`));
  }

  private answer(id: unknown, result: unknown): void {
    this.write({ jsonrpc: "2.0", id, result });
  }

  private write(message: unknown): void {
    console.log(JSON.stringify(message));
  }
}
