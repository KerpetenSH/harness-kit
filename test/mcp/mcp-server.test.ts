import { afterAll, describe, expect, test } from "bun:test";
import {
  capabilitySpec,
  HarnessApplication,
  PermissionError,
  PermissionGroupSet,
  Run,
  ToolError,
  toolSpec,
} from "../../src/index.ts";
import { McpServer } from "../../src/mcp/index.ts";
import { NotesOnlyHarness } from "../harness/NotesOnlyHarness.ts";
import { limits, log, mockClient, promptText, quietLogger } from "../harness-kit-utils.ts";
import { McpTestHarness } from "./McpTestHarness.ts";
import { McpTools } from "./McpTools.ts";
import { fakeServer, gone } from "./mcp-utils.ts";

const groups = new PermissionGroupSet({ ext: ["mcp:fake"], core: [] });
const opened: McpServer[] = [];

async function connected(mode = "plain", timeoutMs = 5000): Promise<McpServer> {
  const server = fakeServer(mode, timeoutMs);

  opened.push(server);
  await server.connect();

  return server;
}

async function state(
  server: McpServer,
): Promise<{ pid: number; client: unknown; cancelled: unknown[]; cwd: string; flag: string | null }> {
  return (await server.call("state", {}, new AbortController().signal)) as never;
}

afterAll(async () => {
  for (const server of opened) await server.close();
});

describe("McpServer", () => {
  test("gives the server's tools as kit tools under its name and its permission, and says which it leaves out", async () => {
    const server = await connected();

    expect(server.permission).toBe("mcp:fake");

    expect(server.tools.map((tool) => toolSpec(tool).name)).toEqual([
      "fake_echo",
      "fake_sum",
      "fake_fail",
      "fake_picture",
      "fake_slow",
      "fake_mixed",
      "fake_mute",
      "fake_crash",
      "fake_state",
      "fake_read_file",
      "fake_bare",
    ]);

    const echo = toolSpec(server.tools[0] as never);

    expect(echo.description).toBe("Says the text back.");

    expect(echo.uses.map((use) => capabilitySpec(use.capability))).toEqual([
      { name: "mcp-fake", description: "The MCP server fake.", permission: "mcp:fake" },
    ]);

    expect(toolSpec(server.tools[10] as never).description).toBe("The tool bare of the MCP server fake.");

    expect(server.skipped).toEqual([
      {
        tool: "weird",
        reason: "tool fake_weird has an input JSON Schema that cannot be read: Reference not found: #/nowhere",
      },
    ]);

    expect((await state(server)).client).toEqual({ name: "harness-kit", version: "0.0.0" });
  });

  test("lists every tool as the server gives it, with its own name, description and input schema, in its order", async () => {
    const server = await connected();

    const nothing = { type: "object", properties: {} };
    const text = { type: "object", properties: { text: { type: "string" } }, required: ["text"] };

    const tools = [
      { name: "echo", description: "Says the text back.", inputSchema: text },
      {
        name: "sum",
        description: "Adds two numbers.",
        inputSchema: {
          type: "object",
          properties: { a: { type: "number" }, b: { type: "number" } },
          required: ["a", "b"],
        },
      },
      { name: "fail", description: "Always fails.", inputSchema: nothing },
      { name: "picture", description: "Gives an image.", inputSchema: nothing },
      {
        name: "slow",
        description: "Answers after a while.",
        inputSchema: { type: "object", properties: { ms: { type: "number" } }, required: ["ms"] },
      },
      { name: "mixed", description: "Gives data and an image.", inputSchema: nothing },
      { name: "mute", description: "Fails without a word.", inputSchema: nothing },
      { name: "crash", description: "Ends the server without an answer.", inputSchema: nothing },
      {
        name: "state",
        description: "Tells the server's process id, its client and the calls that were cancelled.",
        inputSchema: nothing,
      },
      { name: "read.file", description: "Has a name a model cannot call.", inputSchema: nothing },
      {
        name: "weird",
        description: "Has an input schema that cannot be read.",
        inputSchema: { type: "object", properties: { where: { $ref: "#/nowhere" } } },
      },
      { name: "bare", inputSchema: nothing },
    ];

    expect(server.listed).toStrictEqual(tools);

    expect(await server.call(server.listed[0]?.name ?? "", { text: "by name" }, new AbortController().signal)).toBe(
      "you said by name",
    );

    const paged = await connected("paged");

    expect(paged.listed).toStrictEqual(tools.slice(0, 3));
  });

  test("a program runs the tools through a harness, under the permission group of the run", async () => {
    const server = await connected();

    McpTools.listed.push(...server.tools);

    const app = await HarnessApplication.create({
      entries: [McpTestHarness],
      permissionGroups: groups,
      logger: quietLogger(),
    });

    await app.start();

    const harness = await app.resolve(McpTestHarness);
    const run = (group: string): Run => new Run(groups.grant(group), { container: app.container, test: true });
    const toolbox = harness.toolbox(run("ext"));

    expect(await toolbox.execute("fake_echo", { text: "hi" })).toEqual({ ok: true, output: "you said hi" });
    expect(await toolbox.execute("fake_sum", { a: 1, b: 2 })).toEqual({ ok: true, output: { total: 3 } });
    expect(await toolbox.execute("fake_read_file", {})).toEqual({ ok: true, output: "read.file ran" });
    expect(await toolbox.execute("fake_fail", {})).toEqual({ ok: false, error: "it broke" });

    expect(await toolbox.execute("fake_picture", {})).toEqual({
      ok: true,
      output: [{ type: "image", data: "aGk=", mimeType: "image/png" }],
    });

    const refused = await toolbox.execute("fake_echo", { text: 5 });

    expect(refused.ok).toBe(false);

    if (!refused.ok) expect(refused.error).toStartWith("invalid input for fake_echo: ");

    expect(harness.toolbox(run("core")).specs.map((spec) => spec.name)).toEqual(["read_file"]);

    const mock = mockClient([{ toolCalls: [{ name: "fake_echo", input: { text: "model" } }] }, { text: "done" }]);

    const answered = await harness.runText("demo", {
      llm: mock.client,
      run: run("ext"),
      limits: limits(),
      now: () => 0,
      log,
    });

    expect(answered).toMatchObject({ value: "done", toolCalls: 1 });
    expect(promptText(mock.calls[1])).toContain("you said model");

    const { pid } = await state(server);

    expect(await app.stop()).toBe(0);
    expect(await gone(pid)).toBe(true);
  });

  test("a call is bounded by the time limit, and a cancelled call tells the server", async () => {
    const server = await connected("plain", 300);
    const start = Date.now();

    const late = await server.call("slow", { ms: 5000 }, new AbortController().signal).catch((error: unknown) => error);

    expect(late).toBeInstanceOf(ToolError);
    expect((late as ToolError).message).toMatch(/^the MCP server fake failed the call of slow: .*timed out/i);
    expect(Date.now() - start).toBeGreaterThanOrEqual(290);
    expect(Date.now() - start).toBeLessThan(2000);
    expect(await server.call("echo", { text: "still here" }, new AbortController().signal)).toBe("you said still here");

    const patient = await connected("plain", 5000);
    const cancel = new AbortController();
    const waiting = patient.call("slow", { ms: 5000 }, cancel.signal);

    setTimeout(() => cancel.abort(), 100);

    await expect(waiting).rejects.toThrow("the MCP server fake failed the call of slow: ");

    await Bun.sleep(100);

    expect((await state(patient)).cancelled.length).toBe(1);
  });

  test("a server that crashes turns its calls into tool errors, and close ends the server's process", async () => {
    const crashing = await connected();

    const crashed = await crashing.call("crash", {}, new AbortController().signal).catch((error: unknown) => error);

    expect(crashed).toBeInstanceOf(ToolError);
    expect((crashed as ToolError).message).toStartWith("the MCP server fake failed the call of crash: ");

    const after = await crashing
      .call("echo", { text: "hi" }, new AbortController().signal)
      .catch((error: unknown) => error);

    expect(after).toBeInstanceOf(ToolError);
    expect((after as ToolError).message).toBe("the MCP server fake is not running");

    const closing = await connected();
    const { pid } = await state(closing);

    await closing.close();
    await closing.close();

    expect(await gone(pid)).toBe(true);

    await expect(closing.call("echo", { text: "hi" }, new AbortController().signal)).rejects.toThrow(
      "the MCP server fake is not running",
    );

    await expect(closing.connect()).rejects.toThrow(
      "the MCP server fake was closed; build a new McpServer to connect again",
    );
  });

  test("reads every page of the tool list, and starts the program with the environment and the folder it is given", async () => {
    const paged = fakeServer("paged");

    opened.push(paged);
    await paged.connect();

    expect(paged.tools.map((tool) => toolSpec(tool).name)).toEqual(["fake_echo", "fake_sum", "fake_fail"]);

    const placed = fakeServer("plain", 5000, { cwd: import.meta.dir, env: { KIT_FAKE_FLAG: "set" } });

    opened.push(placed);
    await placed.connect();

    expect(await state(placed)).toMatchObject({ cwd: import.meta.dir, flag: "set" });
    expect((await state(await connected())).flag).toBeNull();
  });

  test("gives data and other content together, and names a failure that has no message", async () => {
    const server = await connected();
    const signal = new AbortController().signal;

    expect(await server.call("sum", { a: 1, b: 2 }, signal)).toEqual({ total: 3 });

    expect(await server.call("mixed", {}, signal)).toEqual({
      structuredContent: { n: 1 },
      content: [{ type: "image", data: "aGk=", mimeType: "image/png" }],
    });

    await expect(server.call("mute", {}, signal)).rejects.toThrow(
      "the MCP server fake failed the call of mute without a message",
    );
  });

  test("a server that does not start throws an error that names it, and another server still connects", async () => {
    const missing = new McpServer({ name: "missing", transport: { command: "no-such-program-for-the-kit-test" } });

    await expect(missing.connect()).rejects.toThrow("the MCP server missing did not start: ");

    await expect(fakeServer("broken").connect()).rejects.toThrow(
      /^the MCP server fake did not start: .*\nno license for this server$/s,
    );

    await expect(fakeServer("silent", 300).connect()).rejects.toThrow("the MCP server fake did not start: ");

    await expect(fakeServer("clash").connect()).rejects.toThrow(
      'the MCP server fake did not start: two tools become fake_a_b: "a.b" and "a b"; a tool name is unique',
    );

    expect((await connected()).tools.length).toBe(11);
  });

  test("a server over HTTP is reached with the headers of its transport", async () => {
    const seen: (string | null)[] = [];

    const http = Bun.serve({
      port: 0,
      fetch: async (request) => {
        seen.push(request.headers.get("authorization"));

        if (request.method !== "POST") return new Response(null, { status: 405 });

        const message = (await request.json()) as {
          id?: unknown;
          method?: string;
          params?: { protocolVersion?: string };
        };

        const reply = (result: unknown): Response => Response.json({ jsonrpc: "2.0", id: message.id, result });

        if (message.method === "initialize") {
          return reply({
            protocolVersion: message.params?.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "http-fake", version: "1.0.0" },
          });
        }

        if (message.method === "tools/list") {
          return reply({ tools: [{ name: "echo", inputSchema: { type: "object", properties: {} } }] });
        }

        if (message.method === "tools/call") return reply({ content: [{ type: "text", text: "over http" }] });

        return new Response(null, { status: 202 });
      },
    });

    const server = new McpServer({
      name: "web",
      timeoutMs: 3000,
      transport: { url: `http://localhost:${http.port}/mcp`, headers: { authorization: "Bearer test" } },
    });

    try {
      await server.connect();

      expect(server.tools.map((tool) => toolSpec(tool).name)).toEqual(["web_echo"]);
      expect(await server.call("echo", {}, new AbortController().signal)).toBe("over http");
      expect(new Set(seen)).toEqual(new Set(["Bearer test"]));
    } finally {
      await server.close();
      await http.stop(true);
    }
  });

  test("refuses a name that is no permission word, a time limit that is not over 0, and tools read before connect", () => {
    const transport = { command: "true" };

    expect(() => new McpServer({ name: "My Server", transport })).toThrow(
      'the MCP server name "My Server" is not a lowercase word of at most 32 letters, digits and hyphens, like jira',
    );

    expect(() => new McpServer({ name: "a".repeat(33), transport })).toThrow("is not a lowercase word of at most 32");

    expect(() => new McpServer({ name: "jira", transport: { command: "true", url: "http://localhost/mcp" } })).toThrow(
      "the MCP server jira has a command and a url; a transport is one of the two",
    );

    expect(() => new McpServer({ name: "jira", transport, timeoutMs: 0 })).toThrow(
      "the time limit of the MCP server jira is over 0 ms, not 0 ms",
    );

    expect(() => new McpServer({ name: "jira", transport }).tools).toThrow(
      "the MCP server jira is not connected; await connect() first",
    );

    expect(() => new McpServer({ name: "jira", transport }).listed).toThrow(
      "the MCP server jira is not connected; await connect() first",
    );

    expect(() => new McpServer({ name: "jira", transport }).tool("search")).toThrow(
      "the MCP server jira is not connected; await connect() first",
    );
  });

  test("picks a tool by the name the server lists it under, and refuses one it does not offer", async () => {
    const server = await connected();

    expect(["echo", "read.file"].map((name) => toolSpec(server.tool(name)).name)).toEqual([
      "fake_echo",
      "fake_read_file",
    ]);

    expect(server.tool("sum")).toBe(server.tools[1] as never);

    expect(() => server.tool("weird")).toThrow(
      "the MCP server fake offers no tool weird: tool fake_weird has an input JSON Schema that cannot be read: Reference not found: #/nowhere",
    );

    expect(() => server.tool("nowhere")).toThrow("the MCP server fake lists no tool nowhere");
  });

  test("its tools are tools of one run of a harness that lists none, under the server's permission", async () => {
    const server = await connected();
    const tools = ["echo", "sum"].map((name) => server.tool(name));
    const mock = mockClient([{ toolCalls: [{ name: "fake_echo", input: { text: "run" } }] }, { text: "done" }]);

    const answered = await new NotesOnlyHarness().runText("demo", {
      llm: mock.client,
      run: new Run(groups.grant("ext"), { test: true }),
      limits: limits(),
      now: () => 0,
      log,
      tools,
    });

    expect(answered).toMatchObject({ value: "done", toolCalls: 1 });
    expect(mock.calls[0]?.tools?.map((tool) => tool.name)).toEqual(["fake_echo", "fake_sum"]);
    expect(promptText(mock.calls[1])).toContain("you said run");

    const refused = mockClient([{ text: "never" }]);

    const stopped = new NotesOnlyHarness().runText("demo", {
      llm: refused.client,
      run: new Run(groups.grant("core"), { test: true }),
      limits: limits(),
      now: () => 0,
      log,
      tools,
    });

    await expect(stopped).rejects.toBeInstanceOf(PermissionError);

    await expect(stopped).rejects.toThrow(
      "the harness notes-only cannot run its tool fake_echo: it needs the capability mcp-fake, whose permission mcp:fake",
    );

    expect(refused.calls.length).toBe(0);
  });
});
