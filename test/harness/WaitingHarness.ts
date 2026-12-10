import { Harness } from "../../src/index.ts";
import { AskingTool } from "../tool/AskingTool.ts";
import { WaitingTool } from "../tool/WaitingTool.ts";
import { TestHarness } from "./TestHarness.ts";

@Harness({ name: "waiting", tools: [WaitingTool, AskingTool], permissions: [] })
export class WaitingHarness extends TestHarness {}
