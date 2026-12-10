import { Harness, harnessSpec } from "../../src/index.ts";
import { ChatTestHarness } from "./ChatTestHarness.ts";

@Harness({ name: "self-listing", tools: () => harnessSpec(SelfListingHarness).tools })
export class SelfListingHarness extends ChatTestHarness {}
