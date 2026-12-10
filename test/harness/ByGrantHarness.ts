import { Harness } from "../../src/index.ts";
import { FakeGrepTool } from "../tool/FakeGrepTool.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";
import { OptionalSearchTool } from "../tool/OptionalSearchTool.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";

@Harness({ name: "by-grant", tools: [FakeReadFileTool, FakeGrepTool, OptionalSearchTool], toolsByGrant: true })
export class ByGrantHarness extends ChatTestHarness {}
