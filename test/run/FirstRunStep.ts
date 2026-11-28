import { FlowStep, FlowStepBase, Use } from "../../src/index.ts";
import { CountedService } from "./CountedService.ts";
import type { RunInput } from "./types/run.ts";

@FlowStep({ name: "first-run", description: "Reads the counted service of the run." })
export class FirstRunStep extends FlowStepBase {
  @Use(CountedService)
  private readonly counted!: CountedService;

  public execute(_state: RunInput) {
    return { first: this.counted.id };
  }
}
