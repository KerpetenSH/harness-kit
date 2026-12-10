import { Harness } from "../../src/index.ts";
import { ChatTestHarness } from "../harness/ChatTestHarness.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";
import { McpTools } from "./McpTools.ts";

@Harness({ name: "mcp-test", tools: () => [FakeReadFileTool, ...McpTools.listed], toolsByGrant: true })
export class McpTestHarness extends ChatTestHarness {}
