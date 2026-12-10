---
"@kerpetensh/harness-kit": minor
---

Add tool call interceptors: `interceptors` in the options of `run`, `runText`, `runWithNotes` and `open`. An interceptor's `before` lets a call run, refuses it with a text the model reads, or gives it another input, which the tool checks against its schema; its `after` gives what the model is sent. They run in order and the first deny wins. A denied or rewritten call counts in `toolCalls` and is logged with the interceptor's name, and time an interceptor waits inside `offTheClock` is kept out of the deadlines.
