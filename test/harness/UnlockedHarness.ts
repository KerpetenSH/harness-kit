import { Harness } from "../../src/index.ts";
import { UnlockedTool } from "../tool/tool-utils.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";

@Harness({ name: "unlocked", tools: [UnlockedTool] })
export class UnlockedHarness extends ChatTestHarness {}
