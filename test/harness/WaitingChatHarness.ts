import { Harness } from "../../src/index.ts";
import { WaitingTool } from "../tool/WaitingTool.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";

@Harness({ name: "waiting-chat", tools: [WaitingTool], permissions: [] })
export class WaitingChatHarness extends ChatTestHarness {}
