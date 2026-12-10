import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  capabilitySpec,
  defineCapability,
  defineTool,
  discoverComponents,
  HarnessApplication,
  HarnessWiring,
  PermissionGroupSet,
  Run,
  toolSpec,
} from "../../src/index.ts";
import { Builds } from "../capability/Builds.ts";
import { SearchCapability } from "../capability/SearchCapability.ts";
import { DefinedByGrantHarness } from "../harness/DefinedByGrantHarness.ts";
import { DefinedToolHarness } from "../harness/DefinedToolHarness.ts";
import { UnlockedHarness } from "../harness/UnlockedHarness.ts";
import {
  bodies,
  limits,
  log,
  mockClient,
  promptText,
  quietLogger,
  resetRecords,
  typeErrors,
} from "../harness-kit-utils.ts";
import { DemoClock, EchoTool, Greeter, GreetTool, greetingKey } from "./tool-utils.ts";

const groups = new PermissionGroupSet({
  full: ["demo:greet", "demo:time", "repo:search"],
  greet: ["demo:greet", "demo:time"],
  time: ["demo:time"],
});

async function program(): Promise<HarnessApplication> {
  Builds.made.length = 0;

  const app = await HarnessApplication.create({
    entries: [DefinedToolHarness],
    permissionGroups: groups,
    logger: quietLogger(),
  });

  await app.start();

  return app;
}

function runIn(app: HarnessApplication, group: string, greeting = "Hello"): Run {
  return new Run(groups.grant(group), {
    container: app.container,
    test: true,
    values: { [greetingKey.key]: greeting },
  });
}

describe("defineTool and defineCapability", () => {
  test("give classes that carry what @Tool and @Capability record", () => {
    expect(GreetTool.name).toBe("DemoGreetTool");
    expect(Greeter.name).toBe("Greeter");

    expect(toolSpec(GreetTool)).toMatchObject({
      name: "demo_greet",
      description: "Greets someone.",
      uses: [
        { field: "greeter", capability: Greeter, required: true },
        { field: "searcher", capability: SearchCapability, required: false },
      ],
    });

    expect(capabilitySpec(Greeter)).toEqual({
      name: "greeter",
      description: "Greets by name.",
      permission: "demo:greet",
      scope: "run",
    });

    expect(capabilitySpec(DemoClock)).toEqual({ name: "demo-clock", description: "", permission: "demo:time" });
  });

  test("a program discovers them from its harness, passes the startup checks and runs them", async () => {
    resetRecords();

    expect(discoverComponents([DefinedToolHarness])).toEqual([
      DefinedToolHarness,
      GreetTool,
      EchoTool,
      Greeter,
      SearchCapability,
      DemoClock,
    ]);

    const app = await program();
    const harness = await app.resolve(DefinedToolHarness);

    const mock = mockClient([
      { toolCalls: [{ name: "demo_greet", input: { name: "Ada" } }] },
      { toolCalls: [{ name: "demo_echo", input: { text: "hi" } }] },
      { text: "Greeted." },
    ]);

    const answered = await harness.runText("demo", {
      llm: mock.client,
      run: runIn(app, "full"),
      limits: limits(),
      now: () => 0,
      log,
    });

    expect(answered.value).toBe("Greeted.");
    expect(answered.toolCalls).toBe(2);
    expect(bodies).toEqual([{ name: "demo_greet", input: { name: "Ada" } }]);
    expect(promptText(mock.calls[1])).toContain("Hello, Ada!");
    expect(promptText(mock.calls[2])).toContain("noon");
    expect(await app.stop()).toBe(0);
  });

  test("a use follows the run's grant as a @Use field does", async () => {
    const app = await program();
    const harness = await app.resolve(DefinedToolHarness);

    expect(await harness.toolbox(runIn(app, "full")).execute("demo_greet", { name: "Ada" })).toEqual({
      ok: true,
      output: { greeting: "Hello, Ada!", found: ["Ada"] },
    });

    expect(await harness.toolbox(runIn(app, "greet")).execute("demo_greet", { name: "Ada" })).toEqual({
      ok: true,
      output: { greeting: "Hello, Ada!", found: null },
    });

    expect(await harness.toolbox(runIn(app, "time")).execute("demo_greet", { name: "Ada" })).toEqual({
      ok: false,
      error:
        'demo_greet failed: DemoGreetTool.greeter needs the capability greeter, which the permission group "time" does not give',
    });

    expect(() => HarnessWiring.admit([DefinedToolHarness], groups.grant("time"))).toThrow(
      "- harness defined needs the permission demo:greet",
    );

    expect(
      new DefinedByGrantHarness().toolbox(new Run(groups.grant("time"), { test: true })).specs.map((spec) => spec.name),
    ).toEqual(["demo_echo"]);
  });

  test("a run capability is built once per run, and a program capability once for the program", async () => {
    const app = await program();
    const harness = await app.resolve(DefinedToolHarness);

    expect(Builds.made).toEqual(["demo-clock"]);

    for (const [greeting, builds] of [
      ["Hello", ["demo-clock", "greeter"]],
      ["Howdy", ["demo-clock", "greeter", "greeter"]],
    ] as const) {
      const toolbox = harness.toolbox(runIn(app, "greet", greeting));

      for (const name of ["Ada", "Bob"]) {
        expect(await toolbox.execute("demo_greet", { name })).toEqual({
          ok: true,
          output: { greeting: `${greeting}, ${name}!`, found: null },
        });
      }

      for (const text of ["a", "b"]) {
        expect(await toolbox.execute("demo_echo", { text })).toEqual({
          ok: true,
          output: { input: { text }, at: "noon", aborted: false },
        });
      }

      expect(Builds.made).toEqual([...builds]);
    }
  });

  test("an input JSON Schema is checked on every call like a Zod schema", async () => {
    const app = await program();
    const toolbox = (await app.resolve(DefinedToolHarness)).toolbox(runIn(app, "time"));
    const refused = await toolbox.execute("demo_echo", { text: 1 });

    expect(refused.ok).toBe(false);

    if (!refused.ok) expect(refused.error).toStartWith("invalid input for demo_echo: ");

    expect(await toolbox.execute("demo_echo", { text: "a" })).toEqual({
      ok: true,
      output: { input: { text: "a" }, at: "noon", aborted: false },
    });
  });

  test("a wrong definition throws where the tool is defined and names the tool", () => {
    const input = z.strictObject({});
    const execute = (): unknown => null;

    expect(() => defineTool({ name: "bad name", description: "x", input, execute })).toThrow(
      'a defined tool has the name "bad name", which a model cannot call; a tool name is 1 to 64 letters, digits, _ or -',
    );

    expect(() => defineTool({ description: "x", input, execute } as never)).toThrow(
      "a defined tool has the name undefined, which a model cannot call; a tool name is 1 to 64 letters, digits, _ or -",
    );

    expect(() => defineTool({ name: "demo_idle", description: "x", input } as never)).toThrow(
      "tool demo_idle has no execute function",
    );

    expect(() => defineTool({ name: "demo_blind", description: "x", execute } as never)).toThrow(
      "tool demo_blind has no input and no inputJsonSchema",
    );

    expect(() => defineTool({ name: "demo_loose", description: "x", input: {}, execute } as never)).toThrow(
      "tool demo_loose has an input that is no zod schema",
    );

    expect(() =>
      defineTool({ name: "demo_both", description: "x", input, inputJsonSchema: { type: "object" }, execute } as never),
    ).toThrow("tool demo_both has an input and an inputJsonSchema; a tool has one of the two");

    expect(() => defineTool({ name: "demo_null", description: "x", input, uses: null, execute } as never)).toThrow(
      "tool demo_null has uses that are no object of capabilities by name",
    );

    expect(() =>
      defineTool({
        name: "demo_symbol",
        description: "x",
        input,
        optionalUses: { [Symbol("clock")]: DemoClock },
        execute,
      }),
    ).toThrow("tool demo_symbol names a use of optionalUses by a symbol; a use has a text name");

    expect(() =>
      defineTool({ name: "demo_broken", description: "x", inputJsonSchema: { type: "nope" } as never, execute }),
    ).toThrow("tool demo_broken has an input JSON Schema that cannot be read: Unsupported type: nope");

    expect(() =>
      defineTool({ name: "demo_taken", description: "x", input, uses: { execute: DemoClock }, execute }),
    ).toThrow("tool demo_taken names a use execute, a name its class already has");

    expect(() =>
      defineTool({
        name: "demo_twice",
        description: "x",
        input,
        uses: { clock: DemoClock },
        optionalUses: { clock: DemoClock },
        execute,
      }),
    ).toThrow("tool demo_twice names the use clock in uses and in optionalUses");
  });

  test("a wrong capability definition throws where it is defined, and a create that gives no object where it is built", () => {
    const create = (): object => ({});

    expect(() => defineCapability({ create } as never)).toThrow(
      "a defined capability has the name undefined; a capability name is a text",
    );

    expect(() => defineCapability({ name: "idle" } as never)).toThrow("capability idle has no create function");

    expect(() => defineCapability({ name: "wide", scope: "program", create } as never)).toThrow(
      'capability wide has the scope "program"; a scope is "run" or left out',
    );

    const Empty = defineCapability({ name: "empty", create: (() => undefined) as never });
    const Late = defineCapability({ name: "late", create: async () => ({}) });

    expect(() => new Empty()).toThrow("the create of capability empty returned undefined, not an object");
    expect(() => new Late()).toThrow("the create of capability late returned a promise; create is not async");
  });

  test("the startup checks refuse a defined tool that uses a capability without a permission", () => {
    expect(HarnessWiring.problems([UnlockedHarness], groups)).toContain(
      "tool demo_unlocked uses the capability unlocked, which declares no permission",
    );
  });
});

describe("defineTool at compile time", () => {
  test("types each use as the instance of its capability, and an optional one as possibly undefined", async () => {
    const probe = (body: string): string =>
      [
        'import { z } from "zod";',
        'import { defineTool } from "../src/index.ts";',
        'import { SearchCapability } from "./capability/SearchCapability.ts";',
        'import { Greeter } from "./tool/tool-utils.ts";',
        "",
        "defineTool({",
        '  name: "probe",',
        '  description: "probe",',
        "  input: z.strictObject({ name: z.string() }),",
        "  uses: { greeter: Greeter },",
        "  optionalUses: { searcher: SearchCapability },",
        `  execute: (input, { uses }) => ${body},`,
        "});",
      ].join("\n");

    const errors = await typeErrors({
      "probe-typed.ts": probe(
        "uses.greeter.greet(input.name).length + (uses.searcher?.search(input.name).length ?? 0)",
      ),
      "probe-optional.ts": probe("uses.searcher.search(input.name)"),
      "probe-unknown.ts": probe("[input, uses.other]"),
      "probe-input.ts": probe("uses.greeter.greet(input.missing)"),
    });

    expect(errors.map(({ file, code }) => ({ file, code }))).toEqual([
      { file: "probe-optional.ts", code: 18048 },
      { file: "probe-unknown.ts", code: 2339 },
      { file: "probe-input.ts", code: 2339 },
    ]);
  }, 60_000);
});
