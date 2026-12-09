import { Capability, runKey, Use } from "@kerpetensh/harness-kit";

@Capability({
  description: "Reads the text file the run is about.",
  permission: "files:read",
  scope: "run",
})
export class TextFile {
  @Use(runKey<string>("path"))
  private readonly path!: string;

  public read(): Promise<string> {
    return Bun.file(this.path).text();
  }
}
