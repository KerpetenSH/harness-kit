import { Harness, type ToolClass } from "../../src/index.ts";
import { FakeGrepTool } from "../tool/FakeGrepTool.ts";
import { GitHeadTool } from "../tool/GitHeadTool.ts";
import { UnmarkedTool } from "../tool/UnmarkedTool.ts";
import { UnmarkedUseTool } from "../tool/UnmarkedUseTool.ts";
import { TestHarness } from "./TestHarness.ts";

@Harness({
  name: "broken",
  tools: [FakeGrepTool, FakeGrepTool, UnmarkedTool as unknown as ToolClass, GitHeadTool, UnmarkedUseTool],
  permissions: ["repo:write"],
})
export class BrokenHarness extends TestHarness {}
