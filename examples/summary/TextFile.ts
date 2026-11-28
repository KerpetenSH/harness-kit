import { Capability, CapabilityBase, RunValue } from "@kerpetensh/harness-kit";

@Capability({
  name: "text-file",
  description: "Reads the text file the run is about.",
  permission: "files:read",
  scope: "run",
})
export class TextFile extends CapabilityBase {
  @RunValue("path")
  private readonly path!: string;

  public read(): Promise<string> {
    return Bun.file(this.path).text();
  }
}
