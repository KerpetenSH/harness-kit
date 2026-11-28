import { Tool, Use } from "@kerpetensh/harness-kit";
import { readFileInput } from "./schemas/summary-schema";
import { TextFile } from "./TextFile";

@Tool({ name: "read_file", description: "Returns the text of the file to summarize.", input: readFileInput })
export class ReadFileTool {
  @Use(TextFile)
  private readonly file!: TextFile;

  public execute(): Promise<string> {
    return this.file.read();
  }
}
