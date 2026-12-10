import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  capabilitySpec,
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

function runIn(app: HarnessApplication, group: string): Run {
  return new Run(groups.grant(group), {
    container: app.container,
    test: true,
    values: { [greetingKey.key]: "Hello" },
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

    for (const group of ["greet", "greet"]) {
      const toolbox = harness.toolbox(runIn(app, group));

      await toolbox.execute("demo_greet", { name: "Ada" });
      await toolbox.execute("demo_greet", { name: "Bob" });
      await toolbox.execute("demo_echo", { text: "a" });
      await toolbox.execute("demo_echo", { text: "b" });
    }

    expect([...Builds.made].sort()).toEqual(["demo-clock", "greeter", "greeter"]);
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
      'tool "bad name" of BadNameTool has a name a model cannot call; a tool name is 1 to 64 letters, digits, _ or -',
    );

    expect(() =>
      defineTool({ name: "demo_broken", description: "x", inputJsonSchema: { type: "nope" } as never, execute }),
    ).toThrow("tool demo_broken has an input JSON Schema that cannot be read: Unsupported type: nope");

    expect(() =>
      defineTool({ name: "demo_taken", description: "x", input, uses: { execute: DemoClock }, execute }),
    ).toThrow("tool demo_taken names a use execute, which is the name of its body");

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
