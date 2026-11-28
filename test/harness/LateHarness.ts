import { Harness } from "../../src/index.ts";
import { LateTool } from "../tool/LateTool.ts";
import { TestHarness } from "./TestHarness.ts";

@Harness({ name: "late", tools: [LateTool], permissions: ["marker:read"] })
export class LateHarness extends TestHarness {}
