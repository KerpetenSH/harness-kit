import { Harness } from "../../src/index.ts";
import { FakeGrepTool } from "../tool/FakeGrepTool.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";
import { TestHarness } from "./TestHarness.ts";

@Harness({ name: "test-with-grep", tools: [FakeReadFileTool, FakeGrepTool], permissions: ["repo:search"] })
export class GrepTestHarness extends TestHarness {}
