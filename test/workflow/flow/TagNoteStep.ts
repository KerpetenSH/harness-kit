import { Service } from "@asenajs/ioc";
import { Use } from "../../../src/index.ts";
import type { TagNoteInput } from "../types/flow.ts";
import { GatedNote } from "./GatedNote.ts";

@Service()
export class TagNoteStep {
  @Use(GatedNote)
  private readonly gated!: GatedNote;

  public execute(state: TagNoteInput) {
    return { tagNote: this.gated.format(state.tag) };
  }
}
