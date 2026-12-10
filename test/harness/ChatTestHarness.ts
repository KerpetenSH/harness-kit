import { Harness, HarnessBase } from "../../src/index.ts";
import { FakeReadFileTool } from "../tool/FakeReadFileTool.ts";

@Harness({ name: "chat", tools: [FakeReadFileTool], permissions: [] })
export class ChatTestHarness extends HarnessBase<string, never> {
  protected instructions(): string {
    return "help the user";
  }

  protected context(request: string): string {
    return `project: ${request}`;
  }
}
