import { Harness } from "../../src/index.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";
import { ClashingReadTool } from "../tool/tool-utils.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";

@Harness({ name: "clashing", tools: () => [FakeReadFileTool, ClashingReadTool] })
export class ClashingToolsHarness extends ChatTestHarness {}
