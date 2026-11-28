import { Harness } from "../../src/index.ts";
import { OptionalSearchTool } from "../tool/OptionalSearchTool.ts";
import { TestHarness } from "./TestHarness.ts";

@Harness({ name: "test-optional", tools: [OptionalSearchTool], permissions: ["repo:read", "repo:search"] })
export class OptionalTestHarness extends TestHarness {}
