import { Harness } from "../../src/index.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";
import { TestHarness } from "./TestHarness.ts";

@Harness({ name: "test", tools: [FakeReadFileTool], permissions: [] })
export class TwinHarness extends TestHarness {}
