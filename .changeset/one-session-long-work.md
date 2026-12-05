---
"@kerpetensh/harness-kit": minor
---

One session can do a long piece of work: a run with a notebook takes assignments, and a run that knows the model's context window compacts its session.

```ts
const run = await harness.runWithNotes(
  request,
  { ...options, assignments: [{ text: partOne }, { text: partTwo }], contextWindow: 200_000 },
  notes,
);

run.assignments[1]?.keys.map((key) => notes.get(key));
```

- **Assignments.** `HarnessOptions.assignments` is the work of the run, one user message after the other. The first is sent with the context, and each later one when the one before it ended: the model replied without a tool call, its tool call budget was used up, or, for an assignment with a `key`, the notebook got a note under that key. A `background` is a longer text that assignments in a row share; it is sent once. `maxToolCalls` now holds for each assignment of such a run. `HarnessRun.assignments` says how each assignment ended, how many tool calls and model steps it took, and which notes were written in it. The `key` of an assignment is its own: while another assignment is open, a notebook call that writes or removes a note under it is refused with an error the model reads. An assignment's `log` fields are on every log line the run writes while that assignment is open.
- **Compaction.** With `HarnessOptions.contextWindow`, the size of the model's context window in tokens, the harness compacts the session after a model step that reaches 80% of it (`HarnessBase.COMPACT_AT`): the model writes a summary of its work, and the session goes on with the context, the open assignment and the summary. `HarnessRun.compactions` counts them. A summary call that fails, or a session that is over the limit again right after a compaction, ends the run with `model_error` and an error that says which.
- **The size from the provider.** `ProviderAdapter.contextWindow(settings, signal)` asks the provider's API for the size of the model's context window: Anthropic's Models API (`max_input_tokens`) and OpenRouter's model list (`context_length`) say it. The OpenAI adapter and the ChatGPT adapter give `undefined` without a request, as does a model the answer does not hold. A request that fails throws.
- **Sessions.** `LlmSession` has three new optional methods, `send`, `summarize` and `restart`, and `AiSdkSession` has them. A hand-written session works as before without them. A run with assignments or a context window is refused before the first model call when its session lacks them, so a session that wraps another must forward them.
- `HarnessRun` has two new fields, `assignments` and `compactions`. Code that builds a `HarnessRun` by hand, such as a test double, must give them.
