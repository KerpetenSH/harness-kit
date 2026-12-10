import { Harness } from "../../src/index.ts";
import { EchoTool, GreetTool } from "../tool/tool-utils.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";

@Harness({ name: "defined-by-grant", tools: [GreetTool, EchoTool], toolsByGrant: true })
export class DefinedByGrantHarness extends ChatTestHarness {}
