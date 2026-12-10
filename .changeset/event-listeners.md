---
"@kerpetensh/harness-kit": minor
---

`events` takes a list of listeners as well as one: each is told every event, in the order of the list. A listener with `isolate: true` that throws no longer ends the run: a warning in the run's log names it (by its `name`), and it gets no further event of that run. A listener without the mark ends the run with its error, as before.
