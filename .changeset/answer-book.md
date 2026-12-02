---
"@kerpetensh/harness-kit": minor
---

A harness can take its answer from tools the model calls while it works, instead of from a final call.

- New `AnswerBook<Output>`: a set of answer tools (`AnswerTool`: a name, a description, an input schema and `run`) and `answer()`. A harness offers one by overriding `HarnessBase.answerBook(request, options)`, which builds a new book for every run, so runs at the same time never share one.
- With a book, the session gets the book's tools beside the harness's own and no answer format on any call, and no closing answer or final call is asked for. Every request of the session differs from the one before only by its new messages, so the whole prefix stays in the provider's prompt cache, and the model can write plain text next to its tool calls.
- A call of an answer tool takes nothing from the tool call budget and still runs after the budget is used up. When the tool call budget runs out, the model gets one more step in which only the answer tools run. A time budget that runs out or a failed model step ends the tool phase at once.
- The answer is what the book holds when the tool phase ends, checked against the harness's `output`. A book without an answer ends the run with no value; its error is the failed model step's error when a step failed, and otherwise `the model gave no answer with its answer tools`. The `final answer` log line says `source=answer_tools`, and each call of an answer tool is logged as `answer tool call`.
- An answer tool named like one of the harness's own tools is refused before the first model call.
