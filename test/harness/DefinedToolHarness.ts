import { Harness } from "../../src/index.ts";
import { EchoTool, GreetTool } from "../tool/tool-utils.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";

@Harness({ name: "defined", tools: [GreetTool, EchoTool] })
export class DefinedToolHarness extends ChatTestHarness {}
