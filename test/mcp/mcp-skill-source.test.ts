import { afterAll, describe, expect, test } from "bun:test";
import { SkillLibrary, ToolError } from "../../src/index.ts";
import { McpServer } from "../../src/mcp/index.ts";
import { FakeSkillCatalog } from "./FakeSkillCatalog.ts";
import { fakeServer } from "./mcp-utils.ts";

const opened: McpServer[] = [];

async function connected(mode: string, timeoutMs = 5000): Promise<McpServer> {
  const server = fakeServer(mode, timeoutMs);

  opened.push(server);
  await server.connect();

  return server;
}

async function library(server: McpServer): Promise<SkillLibrary> {
  const skills = new SkillLibrary({ sources: [server.skillSource()] });

  await skills.open();

  return skills;
}

async function failure(work: Promise<unknown>): Promise<Error> {
  return work.then(
    () => {
      throw new Error("the work did not fail");
    },
    (error: unknown) => error as Error,
  );
}

afterAll(async () => {
  for (const server of opened) await server.close();
});

describe("McpSkillSource", () => {
  test("a library lists the server's skills under its name and reads SKILL.md and a second file", async () => {
    const server = await connected("skills");
    const source = server.skillSource();

    expect(source.origin).toBe("fake");

    const skills = await library(server);

    expect(skills.entries.map((entry) => [entry.id, entry.name, entry.description])).toEqual([
      ["fake:git-workflow", "git-workflow", "Commits in small steps."],
      ["fake:release/notes", "notes", "Writes release notes."],
    ]);

    expect(skills.entries[0]?.files.map((file) => file.path)).toEqual(["SKILL.md", "references/Q&A.md"]);
    expect(skills.entries[0]?.files.every((file) => file.digest?.startsWith("sha256:"))).toBe(true);
    expect(skills.skipped).toEqual([]);
    expect(skills.unlisted).toEqual([]);
    expect(await skills.readText("fake:git-workflow")).toContain("description: Commits in small steps.");
    expect(await skills.readText("fake:git-workflow", "references/Q&A.md")).toBe("Ask before a force push.\n");
    expect(await skills.readText("fake:release/notes")).toContain("# notes");
    expect(server.tools.length).toBe(11);
  });

  test("reads every page of the skill list", async () => {
    const skills = await library(await connected("skills-paged"));

    expect(skills.entries.map((entry) => entry.id)).toEqual(["fake:git-workflow", "fake:release/notes"]);
  });

  test("a server without the skills extension lists no skill and is no failure", async () => {
    const server = await connected("plain");
    const skills = await library(server);

    expect(await server.skillSource().list()).toEqual({ skills: [], skipped: [] });
    expect(skills.entries).toEqual([]);
    expect(skills.unlisted).toEqual([]);
  });

  test("a server that declares no tools connects with none and still lists its skills", async () => {
    const server = await connected("skills-only");

    expect(server.tools).toEqual([]);
    expect(server.listed).toEqual([]);

    expect((await library(server)).entries.map((entry) => entry.id)).toEqual([
      "fake:git-workflow",
      "fake:release/notes",
    ]);
  });

  test("a dynamic skill, refused entries and skills of another scheme are left out with their reasons, URIs cut", async () => {
    const skills = await library(await connected("skills-odd"));

    expect(skills.entries.map((entry) => entry.id)).toEqual(["fake:git-workflow"]);

    expect(skills.skipped).toEqual([
      {
        origin: "fake",
        path: "broken",
        reason: "the MCP client refused the entry, as it does not follow the MCP Skills extension",
      },
      {
        origin: "fake",
        path: "https://host/x/SKILL.md",
        reason: "the MCP client refused the entry, as it does not follow the MCP Skills extension",
      },
      {
        origin: "fake",
        path: "live",
        reason: "its resources are dynamic, so its files cannot be checked against the listing",
      },
      {
        origin: "fake",
        path: "file:///skills/local/SKILL.md",
        reason: "its URI file:///skills/local/SKILL.md is not a skill:// URI that ends in /SKILL.md",
      },
      {
        origin: "fake",
        path: "https://host/signed/SKILL.md",
        reason: "its URI https://host/signed/SKILL.md is not a skill:// URI that ends in /SKILL.md",
      },
    ]);

    const shown = JSON.stringify(skills.skipped);

    expect(shown).not.toContain("sig-marker-5b2e");
    expect(shown).not.toContain("pass-marker-6e4c");
  });

  test("a file whose size, digest or frontmatter differs from the listing is not given", async () => {
    const skills = await library(await connected("skills-tampered"));

    expect(skills.entries.map((entry) => entry.id)).toEqual([
      "fake:digested",
      "fake:git-workflow",
      "fake:hollow",
      "fake:renamed",
      "fake:sized",
    ]);

    const sized = await failure(skills.read("fake:sized"));

    expect(sized).toBeInstanceOf(ToolError);

    expect(sized.message).toBe(
      "the file SKILL.md of the skill fake:sized cannot be read: the MCP server fake could not give the file SKILL.md of the skill sized: its size differs from the listing",
    );

    expect(await skills.readText("fake:digested")).toContain("name: digested");

    expect((await failure(skills.read("fake:digested", "extra.md"))).message).toEndWith(
      "the MCP server fake could not give the file extra.md of the skill digested: its digest differs from the listing",
    );

    const renamed = (await failure(skills.read("fake:renamed"))).message;

    expect(renamed).toEndWith(
      "the MCP server fake could not give the file SKILL.md of the skill renamed: its frontmatter differs from the listing",
    );

    expect(renamed).not.toContain("secret-marker-3d9f");

    expect((await failure(skills.read("fake:hollow"))).message).toEndWith(
      "the MCP server fake could not give the file SKILL.md of the skill hollow: the answer of the server is not valid",
    );
  });

  test("a listing that takes longer than the time limit fails, and the library keeps the server as unlisted", async () => {
    const server = await connected("skills-slow", 300);
    const start = Date.now();

    await expect(server.skillSource().list()).rejects.toThrow(
      "the MCP server fake could not list its skills: the server did not answer within 300 ms",
    );

    expect(Date.now() - start).toBeLessThan(1400);

    const skills = await library(server);

    expect(skills.entries).toEqual([]);

    expect(skills.unlisted).toEqual([
      {
        origin: "fake",
        reason: "the MCP server fake could not list its skills: the server did not answer within 300 ms",
      },
    ]);
  });

  test("a read on a server that was closed or is gone says that the server is not running", async () => {
    const closing = await connected("skills");
    const fromClosed = await library(closing);

    await closing.close();

    expect((await failure(fromClosed.read("fake:git-workflow"))).message).toBe(
      "the file SKILL.md of the skill fake:git-workflow cannot be read: the MCP server fake is not running, so the file SKILL.md of the skill git-workflow cannot be read",
    );

    await expect(closing.skillSource().list()).rejects.toThrow(
      "the MCP server fake is not running, so its skills cannot be listed",
    );

    const crashing = await connected("skills");
    const fromCrashed = await library(crashing);

    await crashing.call("crash", {}, new AbortController().signal).catch(() => undefined);

    expect((await failure(fromCrashed.read("fake:release/notes"))).message).toEndWith(
      "the MCP server fake is not running, so the file SKILL.md of the skill release/notes cannot be read",
    );
  });

  test("no header value and no URL query of the transport is in a failure of the source", async () => {
    const token = "Bearer header-marker-7f3a";
    const query = "query-marker-9c1d";
    const catalog = new FakeSkillCatalog("skills");

    const http = Bun.serve({
      port: 0,
      fetch: async (request) => {
        if (request.method !== "POST") return new Response(null, { status: 405 });

        const message = (await request.json()) as {
          id?: unknown;
          method?: string;
          params?: { protocolVersion?: string; cursor?: unknown };
        };

        const reply = (result: unknown): Response => Response.json({ jsonrpc: "2.0", id: message.id, result });
        const leak = `denied for ${request.headers.get("authorization")} at ${request.url}`;

        const refuse = (): Response =>
          Response.json({ jsonrpc: "2.0", id: message.id, error: { code: -32001, message: leak } });

        if (message.method === "initialize") {
          return reply({
            protocolVersion: message.params?.protocolVersion,
            capabilities: { resources: {}, extensions: { [FakeSkillCatalog.EXTENSION]: {} } },
            serverInfo: { name: "http-fake", version: "1.0.0" },
          });
        }

        if (message.method === "skills/list") {
          return new URL(request.url).pathname === "/down" ? refuse() : reply(catalog.page(message.params?.cursor));
        }

        if (message.method === "resources/read") return refuse();

        return new Response(null, { status: 202 });
      },
    });

    const transport = (path: string): { url: string; headers: Record<string, string> } => ({
      url: `http://localhost:${http.port}${path}?key=${query}`,
      headers: { authorization: token },
    });

    const up = new McpServer({ name: "web", timeoutMs: 3000, transport: transport("/mcp") });
    const down = new McpServer({ name: "down", timeoutMs: 3000, transport: transport("/down") });

    try {
      await up.connect();
      await down.connect();

      const skills = new SkillLibrary({ sources: [up.skillSource(), down.skillSource()] });

      await skills.open();

      expect(skills.entries.map((entry) => entry.id)).toEqual(["web:git-workflow", "web:release/notes"]);

      const read = (await failure(skills.read("web:git-workflow"))).message;
      const listed = skills.unlisted.map((source) => source.reason).join("\n");

      expect(read).toBe(
        "the file SKILL.md of the skill web:git-workflow cannot be read: the MCP server web could not give the file SKILL.md of the skill git-workflow: the server answered with the error code -32001",
      );

      expect(listed).toBe(
        "the MCP server down could not list its skills: the server answered with the error code -32001",
      );

      for (const text of [read, listed]) {
        expect(text).not.toContain("header-marker-7f3a");
        expect(text).not.toContain(query);
      }
    } finally {
      await up.close();
      await down.close();
      await http.stop(true);
    }
  });

  test("a skill source is given only after connect has ended", async () => {
    expect(() => new McpServer({ name: "jira", transport: { command: "true" } }).skillSource()).toThrow(
      "the MCP server jira is not connected; await connect() first",
    );

    const pending = fakeServer("silent", 1000);
    const connecting = pending.connect();

    await Bun.sleep(200);

    expect(() => pending.skillSource()).toThrow("the MCP server fake is not connected; await connect() first");

    await expect(connecting).rejects.toThrow("the MCP server fake did not start: ");
  });
});
