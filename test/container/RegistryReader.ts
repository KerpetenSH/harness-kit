import { Inject, Service } from "@asenajs/ioc";
import { CapabilityRegistry, HarnessRegistry } from "../../src/index.ts";

@Service()
export class RegistryReader {
  @Inject(CapabilityRegistry)
  public readonly capabilities!: CapabilityRegistry;

  @Inject(HarnessRegistry)
  public readonly harnesses!: HarnessRegistry;
}
