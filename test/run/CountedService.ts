import { OnStart, Scope, Service } from "@asenajs/ioc";
import { runKey, Use } from "../../src/index.ts";

/** Counts its builds, reads the run value `label` and warms up in an awaited @OnStart. */
@Service({ name: "test:counted", scope: Scope.PROTOTYPE })
export class CountedService {
  public static built = 0;

  public readonly id: number;

  @Use(runKey<string>("label"))
  public readonly label!: string;

  private warmed = false;

  public constructor() {
    CountedService.built++;
    this.id = CountedService.built;
  }

  public get warm(): boolean {
    return this.warmed;
  }

  @OnStart()
  public async warmUp(): Promise<void> {
    await Bun.sleep(5);

    this.warmed = this.label !== "";
  }
}
