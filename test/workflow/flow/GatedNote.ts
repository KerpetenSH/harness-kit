import { Capability, CapabilityBase } from "../../../src/index.ts";

@Capability({
  name: "gated-note",
  description: "Writes a gated note requiring test permission.",
  scope: "run",
  permission: "flow:write",
})
export class GatedNote extends CapabilityBase {
  public format(tag: string): string {
    return `gated:${tag}`;
  }
}
