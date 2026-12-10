import { describe, expect, test } from "bun:test";
import {
  discoverComponents,
  HarnessApplication,
  HarnessWiring,
  harnessPermissions,
  harnessSpec,
  PermissionGroupSet,
  Run,
  WiringError,
} from "../../src/index.ts";
import { quietLogger } from "../harness-kit-utils.ts";
import { FakeGrepTool } from "../tool/FakeGrepTool.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";
import { StartupTools } from "../tool/StartupTools.ts";
import { EchoTool, Greeter, GreetTool } from "../tool/tool-utils.ts";
import { ClashingToolsHarness } from "./ClashingToolsHarness.ts";
import { HoleToolsHarness } from "./HoleToolsHarness.ts";
import { NoToolListHarness } from "./NoToolListHarness.ts";
import { ReceiverToolsHarness } from "./ReceiverToolsHarness.ts";
import { SelfListingHarness } from "./SelfListingHarness.ts";
import { StartupToolsHarness } from "./StartupToolsHarness.ts";

const core = new PermissionGroupSet({ plan: [], build: [] });

async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }

  throw new Error("it did not fail");
}

describe("a harness whose tools are given by a function", () => {
  test("reads the list once, and the startup checks, the permissions and the grant see the tools it adds", async () => {
    expect(StartupTools.reads).toEqual([]);

    StartupTools.added.push(GreetTool, EchoTool);

    expect(harnessSpec(StartupToolsHarness).tools).toEqual([FakeReadFileTool, GreetTool, EchoTool]);
    expect(harnessPermissions(StartupToolsHarness)).toEqual(["demo:greet", "demo:time", "repo:search"]);
    expect(discoverComponents([StartupToolsHarness])).toContain(Greeter);

    const groups = core.with({ plan: ["demo:time"], build: ["demo:time", "demo:greet", "repo:search"] });

    const app = await HarnessApplication.create({
      entries: [StartupToolsHarness],
      permissionGroups: groups,
      logger: quietLogger(),
    });

    await app.start();

    const harness = await app.resolve(StartupToolsHarness);

    const offered = (group: string): string[] =>
      harness.toolbox(new Run(groups.grant(group), { test: true })).specs.map((spec) => spec.name);

    expect(offered("build")).toEqual(["read_file", "demo_greet", "demo_echo"]);
    expect(offered("plan")).toEqual(["read_file", "demo_echo"]);

    expect(HarnessWiring.admit([StartupToolsHarness], groups.grant("plan"))).toContainEqual({
      harness: "startup",
      tool: "demo_greet",
      capability: "greeter",
      permission: "demo:greet",
      group: "plan",
      hidesTool: true,
    });

    StartupTools.added.push(FakeGrepTool);

    expect(harnessSpec(StartupToolsHarness).tools).toEqual([FakeReadFileTool, GreetTool, EchoTool]);
    expect(StartupTools.reads).toEqual(["startup"]);
    expect(await app.stop()).toBe(0);
  });

  test("an added tool that takes the name of a core tool stops the program, and the error names both", async () => {
    const error = await failure(() =>
      HarnessApplication.create({ entries: [ClashingToolsHarness], logger: quietLogger() }),
    );

    expect(error).toBeInstanceOf(WiringError);

    expect((error as WiringError).message).toContain(
      "two tools are named read_file: FakeReadFileTool and ReadFileTool",
    );

    expect(HarnessWiring.problems([ClashingToolsHarness], core)).toContain(
      "harness clashing has two tools named read_file: FakeReadFileTool and ReadFileTool",
    );
  });

  test("a function that gives no list or its own list is refused where the tools are first read, and a hole at the start", async () => {
    expect(() => harnessSpec(NoToolListHarness).tools).toThrow(
      "harness no-tool-list has no tool list; tools is a list of tool classes or a function that returns one",
    );

    expect(() => harnessSpec(SelfListingHarness).tools).toThrow(
      "harness self-listing reads its own tool list while its tools function gives that list",
    );

    const explicit = await failure(() =>
      HarnessApplication.create({ components: [NoToolListHarness, FakeReadFileTool], logger: quietLogger() }),
    );

    expect((explicit as Error).message).toBe(
      "harness no-tool-list has no tool list; tools is a list of tool classes or a function that returns one",
    );

    expect(discoverComponents([HoleToolsHarness])).toEqual([HoleToolsHarness, FakeReadFileTool]);

    expect(HarnessWiring.problems([HoleToolsHarness], core)).toContain(
      "harness hole holds nothing at entry 1 of its tools, which is likely an import cycle",
    );
  });

  test("a tools function written as a method reads the declaration it stands in", () => {
    expect(harnessSpec(ReceiverToolsHarness).tools).toEqual([FakeReadFileTool]);
  });
});
