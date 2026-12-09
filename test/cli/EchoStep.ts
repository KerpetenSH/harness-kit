import { Inject, Service } from "@asenajs/ioc";
import { ExitCode, type KitInstances, KitNames, type StepContext } from "../../src/index.ts";
import type { EchoInput } from "./types/cli.ts";

@Service()
export class EchoStep {
  @Inject(KitNames.IO)
  private readonly io!: KitInstances[KitNames.IO];

  public execute(state: EchoInput, context: StepContext) {
    if (state.text === "fail") return context.end(context.command.fail(ExitCode.FAILED, "asked to fail"));

    if (state.text === "throw") throw new Error("asked to throw");

    this.io.out(state.text);

    return {};
  }
}
