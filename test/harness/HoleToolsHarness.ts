import { Harness } from "../../src/index.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";

@Harness({ name: "hole", tools: () => [undefined as never, FakeReadFileTool] })
export class HoleToolsHarness extends ChatTestHarness {}
