import { Harness } from "../../src/index.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";

@Harness({ name: "no-tool-list", tools: (() => undefined) as never })
export class NoToolListHarness extends ChatTestHarness {}
