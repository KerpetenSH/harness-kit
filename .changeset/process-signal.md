---
"@kerpetensh/harness-kit": minor
---

A program started by `ProcessCapability` stops on a signal. `collect(args, { timeoutMs, input, signal })` and `stream(args, take, { timeoutMs, input, signal })` take their options as an object; when the signal aborts, the program is killed: `stream` reports `{ kind: "cancelled" }` and `collect` throws the new `ProcessCancelledError`. A tool passes the `signal` of its context, so a cancelled run leaves no command running. With `killGroup: true` in `processSettings()` the program starts in a process group of its own, and the kill, on a signal and at the time limit, reaches the programs it started too. The positional forms `collect(args, timeoutMs, input)` and `stream(args, take, timeoutMs, input)` work as before.

`ProcessOutcome` has the new kind `cancelled`: a `switch` over every kind needs a case for it.
