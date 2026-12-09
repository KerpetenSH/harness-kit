import { Service } from "@asenajs/ioc";
import { Use } from "../../src/index.ts";
import { CountedService } from "./CountedService.ts";
import type { RunInput } from "./types/run.ts";

@Service()
export class FirstRunStep {
  @Use(CountedService)
  private readonly counted!: CountedService;

  public execute(_state: RunInput) {
    return { first: this.counted.id };
  }
}
