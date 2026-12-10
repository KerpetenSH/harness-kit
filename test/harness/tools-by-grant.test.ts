import { describe, expect, test } from "bun:test";
import { HarnessWiring, type LlmAdapter, type LlmSession, PermissionGroupSet, Run } from "../../src/index.ts";
import { SearchCapability } from "../capability/SearchCapability.ts";
import { capturingLogger, limits, log, mockClient } from "../harness-kit-utils.ts";
import { ByGrantHarness } from "./ByGrantHarness.ts";
import { GroupTestHarness } from "./GroupTestHarness.ts";

const groups = new PermissionGroupSet({ plan: ["repo:read"], build: ["repo:read", "repo:search"] });

function run(group: string): Run {
  return new Run(groups.grant(group), { test: true }).give(SearchCapability, new SearchCapability());
}

function offered(call: { readonly tools?: readonly { readonly name: string }[] } | undefined): string[] {
  return (call?.tools ?? []).map((tool) => tool.name);
}

describe("a harness with toolsByGrant", () => {
  test("a group that misses a required permission starts the run and names the tool it hides", () => {
    expect(HarnessWiring.required(ByGrantHarness)).toEqual([]);

    expect(HarnessWiring.admit([ByGrantHarness], groups.grant("plan"))).toEqual([
      {
        harness: "by-grant",
        tool: "grep",
        capability: "search",
        permission: "repo:search",
        group: "plan",
        hidesTool: true,
      },
      { harness: "by-grant", tool: "maybe_grep", capability: "search", permission: "repo:search", group: "plan" },
    ]);

    expect(HarnessWiring.admit([ByGrantHarness], groups.grant("build"))).toEqual([]);

    expect(() => HarnessWiring.admit([ByGrantHarness, GroupTestHarness], groups.grant("plan"))).toThrow(
      "- harness test-groups needs the permission repo:search",
    );
  });

  test("the model is offered only the tools the group gives, and the run says which are hidden", async () => {
    const mock = mockClient([{ toolCalls: [{ name: "grep", input: { pattern: "x" } }] }, { text: "No search here." }]);
    const captured = capturingLogger();

    const planned = await new ByGrantHarness().runText("demo", {
      llm: mock.client,
      run: run("plan"),
      limits: limits(),
      now: () => 0,
      log: captured.log,
    });

    expect(planned.value).toBe("No search here.");
    expect(offered(mock.calls[0])).toEqual(["read_file", "maybe_grep"]);

    expect(JSON.stringify(mock.calls[1]?.prompt)).toContain(
      "Model tried to call unavailable tool 'grep'. Available tools: read_file, maybe_grep.",
    );

    expect(captured.lines.filter((line) => line.message === "tools hidden")).toEqual([
      { level: "info", message: "tools hidden", fields: { harness: "by-grant", group: "plan", tools: "grep" } },
    ]);

    const built = mockClient([{ toolCalls: [{ name: "grep", input: { pattern: "x" } }] }, { text: "Found x." }]);
    const quiet = capturingLogger();

    await new ByGrantHarness().runText("demo", {
      llm: built.client,
      run: run("build"),
      limits: limits(),
      now: () => 0,
      log: quiet.log,
    });

    expect(offered(built.calls[0])).toEqual(["read_file", "grep", "maybe_grep"]);
    expect(JSON.stringify(built.calls[1]?.prompt)).toContain('"matches":["x"]');
    expect(quiet.lines.filter((line) => line.message === "tools hidden")).toEqual([]);
  });

  test("the tools of a conversation follow the group of each turn", async () => {
    const mock = mockClient([{ text: "A plan." }, { text: "Built." }, { text: "Planning again." }]);
    const chat = new ByGrantHarness().open("demo", { llm: mock.client, now: () => 0, log });

    await chat.send("Plan it.", { limits: limits(), run: run("plan") });
    await chat.send("Build it.", { limits: limits(), run: run("build") });
    await chat.send("Plan more.", { limits: limits(), run: run("plan") });

    expect(mock.calls.map(offered)).toEqual([
      ["read_file", "maybe_grep"],
      ["read_file", "grep", "maybe_grep"],
      ["read_file", "maybe_grep"],
    ]);
  });

  test("a session that cannot change its tools refuses a turn with another group", async () => {
    const mock = mockClient([{ text: "A plan." }, { text: "Built." }]);

    const fixed: LlmAdapter = {
      provider: mock.client.provider,
      model: mock.client.model,
      start: (input) => Object.assign(Object.create(mock.client.start(input)), { retool: undefined }) as LlmSession,
    };

    const chat = new ByGrantHarness().open("demo", { llm: fixed, now: () => 0, log });

    await chat.send("Plan it.", { limits: limits(), run: run("plan") });
    await chat.send("Plan more.", { limits: limits(), run: run("plan") });

    await expect(chat.send("Build it.", { limits: limits(), run: run("build") })).rejects.toThrow(
      "has no retool, so the tools of a conversation cannot follow the permission group of its turns",
    );
  });
});
