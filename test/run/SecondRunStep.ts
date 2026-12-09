import { Service } from "@asenajs/ioc";
import { Use } from "../../src/index.ts";
import { CountedService } from "./CountedService.ts";
import type { RunInput } from "./types/run.ts";

@Service()
export class SecondRunStep {
  @Use(CountedService)
  private readonly counted!: CountedService;

  public execute(_state: RunInput) {
    return { second: this.counted.id };
  }
}
