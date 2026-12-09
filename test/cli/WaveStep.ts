import { Inject, Service } from "@asenajs/ioc";
import { type KitInstances, KitNames, type StepContext } from "../../src/index.ts";
import type { WaveInput } from "./types/cli.ts";

@Service()
export class WaveStep {
  @Inject(KitNames.IO)
  private readonly io!: KitInstances[KitNames.IO];

  public execute(state: WaveInput, context: StepContext) {
    this.io.out(`${context.command.program} ${context.command.name} ${state.action}`);

    return {};
  }
}
