import { Tool, Use } from "@kerpetensh/harness-kit";
import { readFileInput } from "./schemas/summary-schema";
import { TextFiles } from "./TextFiles";
import type { ReadFileInput } from "./types/summary";

@Tool({ name: "read_file", description: "Reads a text file and returns its text.", input: readFileInput })
export class ReadFileTool {
  @Use(TextFiles)
  private readonly files!: TextFiles;

  public execute(input: ReadFileInput): Promise<string> {
    return this.files.read(input.path);
  }
}
