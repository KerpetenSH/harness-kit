import { describe, expect, test } from "bun:test";
import {
  HarnessApplication,
  harnessSpec,
  PermissionGroupError,
  type PermissionGroupMap,
  PermissionGroupSet,
  type Run,
} from "../../src/index.ts";
import { Builds } from "../capability/Builds.ts";
import { Reader } from "../capability/Reader.ts";
import { SearchCapability } from "../capability/SearchCapability.ts";
import { GroupTestHarness } from "../harness/GroupTestHarness.ts";
import { bodies, buildingRun, quietLogger, resetRecords } from "../harness-kit-utils.ts";

const groups = new PermissionGroupSet({ read: ["repo:read"] });

function capabilities(group: string): Promise<Run> {
  return buildingRun(groups.grant(group), [Reader, SearchCapability]);
}

describe("permission groups", () => {
  test("a capability outside the chosen group is never built, though its tool is offered", async () => {
    resetRecords();

    const run = await capabilities("read");

    const toolbox = new GroupTestHarness().toolbox(run);

    expect(toolbox.specs.map((spec) => spec.name)).toEqual(["list", "grep"]);
    expect(Builds.made).toEqual([]);

    expect(await toolbox.execute("list", { path: "src" })).toEqual({
      ok: true,
      output: { entries: "entries of src" },
    });

    expect(await toolbox.execute("grep", { pattern: "x" })).toEqual({
      ok: false,
      error:
        'grep failed: FakeGrepTool.searcher needs the capability search, which the permission group "read" does not give',
    });

    expect(bodies.map((body) => body.name)).toEqual(["list", "grep"]);
    expect(Builds.made).toEqual(["reader"]);
  });

  test("an unknown group is refused with the known names, and all cannot be redefined", () => {
    for (const name of ["write", "toString", "", "ALL"]) {
      expect(() => groups.check(name)).toThrow(PermissionGroupError);

      expect(() => groups.grant(name)).toThrow(
        `unknown permission group ${JSON.stringify(name)}; known groups: all, read`,
      );
    }

    const redefined = { all: ["repo:read"] } as unknown as PermissionGroupMap;

    expect(() => new PermissionGroupSet(redefined)).toThrow('the permission group "all" is built in');
  });

  test("a grant names its group and gives the group's permissions, or every permission for all", () => {
    expect(groups.grant("read")).toEqual({ group: "read", every: false, permissions: ["repo:read"] });
    expect(groups.grant("all")).toEqual({ group: "all", every: true });
    expect(groups.names).toEqual(["all", "read"]);
    expect(groups.declared).toEqual([["read", ["repo:read"]]]);
    expect(new PermissionGroupSet({}).declared).toEqual([]);
    expect(() => groups.check("all")).not.toThrow();
  });

  test("all builds every capability a tool reads, each once", async () => {
    resetRecords();

    const run = await capabilities("all");

    const toolbox = new GroupTestHarness().toolbox(run);

    await toolbox.execute("grep", { pattern: "x" });
    await toolbox.execute("list", { path: "a" });
    await toolbox.execute("grep", { pattern: "y" });

    expect(Builds.made).toEqual(["search", "reader"]);
  });

  test("with gives a new set with permissions added to its groups and leaves the first one as it was", () => {
    const added = groups.with({ read: ["repo:search", "repo:read"] });

    expect(added).not.toBe(groups);
    expect(added.grant("read")).toEqual({ group: "read", every: false, permissions: ["repo:read", "repo:search"] });
    expect(groups.grant("read")).toEqual({ group: "read", every: false, permissions: ["repo:read"] });
    expect(groups.with({}).declared).toEqual(groups.declared);
  });

  test("with refuses a group the set does not have unless it is told to create it, and never takes all", () => {
    const unknown = (): PermissionGroupSet => groups.with({ build: ["repo:search"] });

    expect(unknown).toThrow(PermissionGroupError);

    expect(unknown).toThrow(
      'unknown permission group "build"; known groups: all, read. Pass { create: true } to add a group',
    );

    const created = groups.with({ build: ["repo:search"], read: ["repo:search"] }, { create: true });

    expect(created.names).toEqual(["all", "read", "build"]);
    expect(created.grant("build")).toEqual({ group: "build", every: false, permissions: ["repo:search"] });
    expect(groups.names).toEqual(["all", "read"]);

    expect(() => groups.with({ all: ["repo:read"] } as unknown as PermissionGroupMap, { create: true })).toThrow(
      'the permission group "all" is built in and gives every permission already',
    );

    const odd = groups.with({ constructor: ["repo:search"], ["__proto__"]: ["repo:read"] }, { create: true });

    expect(odd.names).toEqual(["all", "read", "constructor", "__proto__"]);
    expect(odd.grant("constructor")).toEqual({ group: "constructor", every: false, permissions: ["repo:search"] });
    expect(odd.grant("__proto__")).toEqual({ group: "__proto__", every: false, permissions: ["repo:read"] });

    expect(() => groups.with({ read: "repo:search" } as unknown as PermissionGroupMap)).toThrow(
      'the additions to the permission group "read" are no list of permissions',
    );
  });

  test("with gives a set that does not change when a list of the first set changes later", () => {
    const held = ["repo:read"];
    const first = new PermissionGroupSet({ read: held, write: ["repo:read"] });
    const added = first.with({ write: ["repo:search"] });

    held.push("repo:search");

    expect(added.grant("read")).toEqual({ group: "read", every: false, permissions: ["repo:read"] });
  });

  test("a set with an added permission that no harness uses still stops the start of a program", async () => {
    const app = await HarnessApplication.create({
      components: [GroupTestHarness, Reader, SearchCapability, ...harnessSpec(GroupTestHarness).tools],
      permissionGroups: groups.with({ read: ["plugin:gone"] }),
      logger: quietLogger(),
    });

    await expect(app.start()).rejects.toThrow(
      "permission group read lists the permission plugin:gone, which no harness lists",
    );
  });
});
