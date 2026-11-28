import { Use } from "../../src/index.ts";
import { Reader } from "../capability/Reader.ts";

export abstract class ReadingTool {
  @Use(Reader)
  protected readonly reader!: Reader;
}
