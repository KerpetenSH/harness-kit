import { Harness } from "../../src/index.ts";
import { FakeGrepTool } from "../tool/FakeGrepTool.ts";
import { FakeListTool } from "../tool/FakeListTool.ts";
import { TestHarness } from "./TestHarness.ts";

@Harness({ name: "test-groups", tools: [FakeListTool, FakeGrepTool], permissions: ["repo:read", "repo:search"] })
export class GroupTestHarness extends TestHarness {}
