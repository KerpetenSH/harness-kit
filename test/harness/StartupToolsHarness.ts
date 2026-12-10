import { Harness } from "../../src/index.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";
import { StartupTools } from "../tool/StartupTools.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";

@Harness({
  name: "startup",
  tools: () => {
    StartupTools.reads.push("startup");

    return [FakeReadFileTool, ...StartupTools.added];
  },
  toolsByGrant: true,
})
export class StartupToolsHarness extends ChatTestHarness {}
