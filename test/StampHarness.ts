import { Harness } from "../src/index.ts";
import { StampTool } from "./StampTool.ts";
import { TestHarness } from "./TestHarness.ts";

@Harness({ name: "stamper", tools: [StampTool], permissions: ["marker:read", "repo:search"] })
export class StampHarness extends TestHarness {}
