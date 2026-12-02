---
"@kerpetensh/harness-kit": minor
---

A harness run can give the model a notebook: the model writes its answer into it while it works, and no final call is made.

```ts
const notes = new Notebook({ entry: findingSchema, holds: "one finding you have confirmed" });
const run = await harness.runWithNotes(request, options, notes);
const findings = notes.values();
```

- New `Notebook<Note>`: a key-value store for one run. `entry` is the schema of one note, `holds` says what one note is, `capacity` is the largest number of notes and `label` gives the line `list_notes` shows beside a key. The caller reads it with `values()`, `keys()`, `get(key)`, `has(key)` and `size`.
- New `HarnessBase.runWithNotes(request, options, notebook)`. The model gets three tools under fixed names beside the harness's own: `write_note` (a key and a note; a key that already holds a note gets the new one in its place), `list_notes` and `remove_note`. A note that does not fit `entry` is refused to the model with the schema error.
- Such a run sends no answer format on any call and asks for no closing answer or final call. Every request of the session differs from the one before only by its new messages, so the whole prefix stays in the provider's prompt cache, and the model can write plain text next to its tool calls.
- A call of a notebook tool takes nothing from the tool call budget and still runs after the budget is used up. When the tool call budget runs out, the model gets one more step in which only the notebook tools run.
- A notebook that is full ends the run after the model step that filled it, with no further model call, so a harness that wants one note, such as a verdict, does not pay for a closing reply.
- A reply that runs into the output limit before the model called a tool or finished it does not end such a run as if the model had ended it: the run has the partial reason `model_error` and the error `the model's reply was cut off at its output limit before it ended the run`, and logs `model step cut off`. `ToolPhaseOutcome` has the new optional `cutOff` for this.
- `runWithNotes` returns a `NotebookRun`: the partial reason, the error, the counts and the usage, with no value. What is in the notebook is for the caller to read and to judge. `HarnessRun` is a `NotebookRun` with a `value`.
- A harness with a tool of its own named like a notebook tool is refused before the first model call.
- `run` works as before.
