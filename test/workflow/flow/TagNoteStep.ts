import { FlowStep, FlowStepBase, Use } from "../../../src/index.ts";
import type { TagNoteInput } from "../types/flow.ts";
import { GatedNote } from "./GatedNote.ts";

@FlowStep({ name: "tag-note", description: "Reads a defined tag field and formats a note." })
export class TagNoteStep extends FlowStepBase {
  @Use(GatedNote)
  private readonly gated!: GatedNote;

  public execute(state: TagNoteInput) {
    return { tagNote: this.gated.format(state.tag) };
  }
}
