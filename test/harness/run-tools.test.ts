import { describe, expect, test } from "bun:test";
import { IocApplication } from "@asenajs/ioc";
import { Notebook, PermissionError, PermissionGroupSet, Run, RunGuard, type ToolClass } from "../../src/index.ts";
import { Builds } from "../capability/Builds.ts";
import { SearchCapability } from "../capability/SearchCapability.ts";
import { TaggedSearch } from "../capability/TaggedSearch.ts";
import { Unmarked } from "../capability/Unmarked.ts";
import { capturingLogger, limits, log, mockClient, noRun, promptText, quietLogger } from "../harness-kit-utils.ts";
import { addInput } from "../schemas/fake-schema.ts";
import { CountedRunTool } from "../tool/CountedRunTool.ts";
import { InjectingRunTool } from "../tool/InjectingRunTool.ts";
import {
  ClashingReadTool,
  GreetTool,
  greetingKey,
  RegisteredTwin,
  RunEchoTool,
  RunEchoTwinTool,
  RunMaybeSearchTool,
  RunNoteTool,
  RunSearchTool,
  RunShoutTool,
  RunTaggedSearchTool,
  RunTwinTool,
  UnlockedTool,
} from "../tool/tool-utils.ts";
import { UnmarkedUseTool } from "../tool/UnmarkedUseTool.ts";
import { ByGrantHarness } from "./ByGrantHarness.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";
import { NotesOnlyHarness } from "./NotesOnlyHarness.ts";
import { TestHarness } from "./TestHarness.ts";

const groups = new PermissionGroupSet({ plan: ["repo:read"], build: ["repo:read", "repo:search"] });

function given(group: string): Run {
  return new Run(groups.grant(group), { test: true }).give(SearchCapability, new SearchCapability());
}

function offered(call: { readonly tools?: readonly { readonly name: string }[] } | undefined): string[] {
  return (call?.tools ?? []).map((tool) => tool.name);
}

function options(llm: ReturnType<typeof mockClient>["client"], run: Run, tools?: readonly ToolClass[]) {
  return { llm, run, limits: limits(), now: () => 0, log, ...(tools === undefined ? {} : { tools }) };
}

describe("tools for one run", () => {
  test("a run offers them after the harness's own tools, a call reaches them, and the next run does not offer them", async () => {
    const harness = new TestHarness();

    const mock = mockClient([
      { toolCalls: [{ name: "run_echo", input: { text: "hi" } }] },
      { text: "done" },
      { text: '{"n":1}' },
    ]);

    const result = await harness.run("request", options(mock.client, given("plan"), [RunEchoTool, RunShoutTool]));

    expect(result).toMatchObject({ value: { n: 1 }, toolCalls: 1 });
    expect(offered(mock.calls[0])).toEqual(["read_file", "run_echo", "run_shout"]);
    expect(promptText(mock.calls[1])).toContain("echo hi");

    const plain = mockClient([{ text: "done" }, { text: '{"n":2}' }]);

    expect((await harness.run("request", options(plain.client, given("plan")))).value).toEqual({ n: 2 });
    expect(offered(plain.calls[0])).toEqual(["read_file"]);
  });

  test("a text run, a run with notes and a conversation take them, and a conversation keeps them over its turns", async () => {
    const text = mockClient([{ toolCalls: [{ name: "run_echo", input: { text: "a" } }] }, { text: "said" }]);

    const answered = await new ChatTestHarness().runText("demo", options(text.client, given("plan"), [RunEchoTool]));

    expect(answered.value).toBe("said");
    expect(promptText(text.calls[1])).toContain("echo a");

    const noted = mockClient([
      {
        toolCalls: [
          { name: "run_echo", input: { text: "b" } },
          { name: "write_note", input: { key: "one", value: { n: 1 } } },
        ],
      },
      { text: "written" },
    ]);

    const notebook = new Notebook({ entry: addInput, holds: "one number" });

    const notes = await new NotesOnlyHarness().runWithNotes(
      "demo",
      options(noted.client, given("plan"), [RunEchoTool]),
      notebook,
    );

    expect(notes.value).toEqual([{ n: 1 }]);
    expect(offered(noted.calls[0])).toEqual(["run_echo", "write_note", "list_notes", "remove_note"]);
    expect(promptText(noted.calls[1])).toContain("echo b");

    const chat = mockClient([
      { toolCalls: [{ name: "run_echo", input: { text: "c" } }] },
      { text: "first" },
      { toolCalls: [{ name: "run_shout", input: { text: "d" } }] },
      { text: "second" },
    ]);

    const chatTools: ToolClass[] = [RunEchoTool, RunShoutTool];

    const conversation = new ChatTestHarness().open("demo", {
      llm: chat.client,
      now: () => 0,
      log,
      tools: chatTools,
    });

    chatTools.pop();

    expect((await conversation.send("one", { limits: limits(), run: given("plan") })).value).toBe("first");

    const turn = { limits: limits(), run: given("plan"), tools: [RunEchoTool] };

    expect((await conversation.send("two", turn)).value).toBe("second");
    expect(chat.calls.map(offered)).toEqual(Array(4).fill(["read_file", "run_echo", "run_shout"]));
    expect(promptText(chat.calls[3])).toContain("D");
  });

  test("a name an own tool, a notebook tool or another tool of the run has, and a class that is no tool, stop the run before the model is called", async () => {
    const refused = async (
      start: (llm: ReturnType<typeof mockClient>["client"]) => Promise<unknown>,
      message: string,
    ): Promise<void> => {
      const mock = mockClient([{ text: "never" }]);

      await expect(start(mock.client)).rejects.toThrow(message);
      expect(mock.calls.length).toBe(0);
    };

    await refused(
      (llm) => new ChatTestHarness().runText("demo", options(llm, given("plan"), [ClashingReadTool])),
      "the harness chat got the tool read_file for its run, a name one of its own tools has",
    );

    await refused(
      (llm) =>
        new NotesOnlyHarness().runWithNotes(
          "demo",
          options(llm, given("plan"), [RunNoteTool]),
          new Notebook({ entry: addInput, holds: "one number" }),
        ),
      "the harness notes-only got the tool write_note for its run, a name a notebook tool has",
    );

    await refused(
      (llm) => new ChatTestHarness().runText("demo", options(llm, given("plan"), [RunEchoTool, RunEchoTwinTool])),
      "the harness chat got two tools named run_echo for its run",
    );

    await refused(
      (llm) => new ChatTestHarness().runText("demo", options(llm, given("plan"), [Unmarked as unknown as ToolClass])),
      "the harness chat got Unmarked in the tools of its run, which is no tool; mark it with @Tool or make it with defineTool",
    );

    await refused(
      (llm) => new ChatTestHarness().runText("demo", options(llm, given("plan"), [InjectingRunTool])),
      "the harness chat got the tool injecting for its run, which has the injected field tag; a run tool is made with new, so it cannot have injected fields: use uses, or make it with defineTool",
    );
  });

  test("a capability without a permission or without @Capability stops the run as it stops the application", async () => {
    const unlocked = mockClient([{ text: "never" }]);

    await expect(
      new ChatTestHarness().runText("demo", options(unlocked.client, noRun(), [UnlockedTool])),
    ).rejects.toThrow(
      "the harness chat cannot run its tool demo_unlocked: tool demo_unlocked uses the capability unlocked, which declares no permission",
    );

    const unmarked = mockClient([{ text: "never" }]);

    await expect(
      new ChatTestHarness().runText("demo", options(unmarked.client, noRun(), [UnmarkedUseTool])),
    ).rejects.toThrow(
      "the harness chat cannot run its tool unmarked_use: tool unmarked_use uses Unmarked in its field thing, which is not marked with @Capability",
    );

    expect([...unlocked.calls, ...unmarked.calls].length).toBe(0);
  });

  test("a required capability the group does not give stops the run, or hides the tool with toolsByGrant", async () => {
    const mock = mockClient([{ text: "never" }]);
    const stopped = new ChatTestHarness().runText("demo", options(mock.client, given("plan"), [RunSearchTool]));

    await expect(stopped).rejects.toBeInstanceOf(PermissionError);

    await expect(stopped).rejects.toThrow(
      'the harness chat cannot run its tool run_search: it needs the capability search, whose permission repo:search the permission group "plan" does not give',
    );

    expect(mock.calls.length).toBe(0);

    const hiding = mockClient([{ text: "no search" }]);
    const captured = capturingLogger();

    await new ByGrantHarness().runText("demo", {
      ...options(hiding.client, given("plan"), [RunSearchTool, RunEchoTool]),
      log: captured.log,
    });

    expect(offered(hiding.calls[0])).toEqual(["read_file", "maybe_grep", "run_echo"]);

    expect(captured.lines.filter((line) => line.message === "tools hidden")).toEqual([
      {
        level: "info",
        message: "tools hidden",
        fields: { harness: "by-grant", group: "plan", tools: "grep, run_search" },
      },
    ]);

    const searching = mockClient([{ toolCalls: [{ name: "run_search", input: { pattern: "x" } }] }, { text: "found" }]);

    await new ChatTestHarness().runText("demo", options(searching.client, given("build"), [RunSearchTool]));

    expect(promptText(searching.calls[1])).toContain('"matches":["x"]');
  });

  test("a tool that toolsByGrant hides is never made, and one it offers is made once", async () => {
    const plan = given("plan");
    const build = given("build");

    Builds.made.length = 0;

    await new ByGrantHarness().runText("demo", options(mockClient([{ text: "a" }]).client, plan, [CountedRunTool]));

    expect(Builds.made).toEqual([]);

    await new ByGrantHarness().runText("demo", options(mockClient([{ text: "b" }]).client, build, [CountedRunTool]));

    expect(Builds.made).toEqual(["counted_search"]);
  });

  test("an optional capability the group does not give reads undefined, and one the run cannot reach stops it", async () => {
    const maybe = mockClient([{ toolCalls: [{ name: "run_maybe_search", input: { pattern: "x" } }] }, { text: "ok" }]);

    await new ChatTestHarness().runText("demo", options(maybe.client, given("plan"), [RunMaybeSearchTool]));

    expect(promptText(maybe.calls[1])).toContain('"value":{"searcher":"undefined"}}');

    const lonely = mockClient([{ text: "never" }]);
    const bare = new Run(groups.grant("build"), { test: true });

    await expect(
      new ChatTestHarness().runText("demo", options(lonely.client, bare, [RunMaybeSearchTool])),
    ).rejects.toThrow(
      "the harness chat cannot run its tool run_maybe_search: it uses the capability search, which this run can neither build nor was given; register it in the container or give it to the run",
    );

    expect(lonely.calls.length).toBe(0);
  });

  test("a run with a container builds what its tools use: a registered capability, and a defined one it does not hold", async () => {
    const app = await IocApplication.create({
      components: [RunGuard, SearchCapability, TaggedSearch],
      instances: { "search-tag": "registered" },
      logger: quietLogger(),
    });

    await app.start();
    Builds.made.length = 0;

    const greeting = new PermissionGroupSet({ greet: ["demo:greet", "repo:search"] });

    const run = new Run(greeting.grant("greet"), {
      container: app.container,
      test: true,
      values: { [greetingKey.key]: "Hi" },
    });

    const mock = mockClient([
      {
        toolCalls: [
          { name: "demo_greet", input: { name: "Ada" } },
          { name: "run_tagged_search", input: { pattern: "Ada" } },
        ],
      },
      { text: "greeted" },
    ]);

    await new ChatTestHarness().runText("demo", options(mock.client, run, [GreetTool, RunTaggedSearchTool]));

    expect(promptText(mock.calls[1])).toContain('"greeting":"Hi, Ada!","found":["Ada"]');
    expect(promptText(mock.calls[1])).toContain('"matches":["registered:Ada"]');
    expect(Builds.made.toSorted()).toEqual(["greeter", "search"]);
  });

  test("a capability whose name the container gave another class stops the run with an error that names both", async () => {
    const app = await IocApplication.create({ components: [RunGuard, RegisteredTwin], logger: quietLogger() });

    await app.start();

    const twins = new PermissionGroupSet({ twin: ["demo:twin"] });
    const run = new Run(twins.grant("twin"), { container: app.container, test: true });
    const mock = mockClient([{ text: "never" }]);

    await expect(new ChatTestHarness().runText("demo", options(mock.client, run, [RunTwinTool]))).rejects.toThrow(
      "two capabilities are named capability:twin: the container registered one Twin under it, and Twin is another class",
    );

    expect(mock.calls.length).toBe(0);
  });

  test("two runs at the same time do not see each other's tools", async () => {
    const harness = new ChatTestHarness();
    const echo = mockClient([{ toolCalls: [{ name: "run_shout", input: { text: "x" } }] }, { text: "one" }]);
    const shout = mockClient([{ toolCalls: [{ name: "run_echo", input: { text: "y" } }] }, { text: "two" }]);

    await Promise.all([
      harness.runText("demo", options(echo.client, given("plan"), [RunEchoTool])),
      harness.runText("demo", options(shout.client, given("plan"), [RunShoutTool])),
    ]);

    expect(offered(echo.calls[0])).toEqual(["read_file", "run_echo"]);
    expect(offered(shout.calls[0])).toEqual(["read_file", "run_shout"]);
    expect(promptText(echo.calls[1])).toContain("Model tried to call unavailable tool 'run_shout'");
    expect(promptText(shout.calls[1])).toContain("Model tried to call unavailable tool 'run_echo'");
  });
});
