import { describe, expect, test } from "bun:test";
import { Harness, harnessPermissions, harnessSpec, toolSpec } from "../../src/index.ts";
import { InferredTool } from "../tool/InferredTool.ts";
import { GrepTestHarness } from "./GrepTestHarness.ts";
import { GroupTestHarness } from "./GroupTestHarness.ts";
import { InferredHarness } from "./InferredHarness.ts";
import { TestHarness } from "./TestHarness.ts";

describe("@Harness", () => {
  test("records the permissions a harness lists", () => {
    expect(harnessSpec(GroupTestHarness).permissions).toEqual(["repo:read", "repo:search"]);
    expect(harnessSpec(GrepTestHarness).permissions).toEqual(["repo:search"]);
    expect(harnessSpec(TestHarness).permissions).toEqual([]);
  });

  test("derives name and permissions when omitted and carries output and finalizeRequest", () => {
    expect(toolSpec(InferredTool).name).toBe("inferred");
    expect(harnessSpec(InferredHarness).name).toBe("inferred");
    expect(harnessSpec(InferredHarness).permissions).toBeUndefined();
    expect(harnessSpec(InferredHarness).finalizeRequest).toBe("Finish now.");
    expect(harnessPermissions(InferredHarness)).toEqual(["repo:search"]);
  });

  test("refuses a permission that is not lowercase words joined by colons", () => {
    for (const permission of ["", "repo read", "Repo:read", "repo:", ":read", "repo::read", "all\n"]) {
      expect(() => Harness({ name: "bad", tools: [], permissions: [permission] })).toThrow(
        `harness bad lists the permission ${JSON.stringify(permission)}; a permission is lowercase words joined by colons, like repo:read`,
      );
    }

    const wrongType = { name: "bad", tools: [], permissions: [1] } as unknown as Parameters<typeof Harness>[0];

    expect(() => Harness(wrongType)).toThrow("harness bad lists the permission 1;");
  });

  test("refuses a permission listed twice and allows omitting permissions", () => {
    expect(() => Harness({ name: "bad", tools: [], permissions: ["repo:read", "repo:search", "repo:read"] })).toThrow(
      "harness bad lists the permission repo:read twice",
    );

    expect(() => Harness({ name: "derived", tools: [] })).not.toThrow();
    expect(() => Harness({ name: "good", tools: [], permissions: ["repo:read", "repo:search"] })).not.toThrow();
  });
});
