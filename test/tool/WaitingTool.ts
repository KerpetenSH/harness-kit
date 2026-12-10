import { Tool, type ToolContext } from "../../src/index.ts";
import { emptyInput } from "../schemas/fake-schema.ts";

@Tool({ name: "waiting", description: "Waits until it is told to stop.", input: emptyInput })
export class WaitingTool {
  public static readonly seen: string[] = [];

  public execute(_input: unknown, context: ToolContext): Promise<unknown> {
    WaitingTool.seen.push(context.signal.aborted ? "aborted at the start" : "started");

    return new Promise((resolve) => {
      context.signal.addEventListener(
        "abort",
        () => {
          WaitingTool.seen.push("aborted");
          resolve({ stopped: true });
        },
        { once: true },
      );
    });
  }
}
