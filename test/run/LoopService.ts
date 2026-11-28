import { RunService, Use } from "../../src/index.ts";

@RunService("test:loop")
export class LoopService {
  @Use(LoopService)
  public readonly self!: LoopService;
}
