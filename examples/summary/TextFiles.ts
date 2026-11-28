import { Capability, CapabilityBase } from "@kerpetensh/harness-kit";

@Capability({ name: "text-files", description: "Reads a text file.", permission: "files:read" })
export class TextFiles extends CapabilityBase {
  public read(path: string): Promise<string> {
    return Bun.file(path).text();
  }
}
