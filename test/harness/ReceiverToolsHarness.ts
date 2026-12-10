import { Harness } from "../../src/index.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";

@Harness({
  name: "receiver",
  tools() {
    return this.name === "receiver" ? [FakeReadFileTool] : [];
  },
})
export class ReceiverToolsHarness extends ChatTestHarness {}
