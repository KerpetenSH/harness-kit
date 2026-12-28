---
"@kerpetensh/harness-kit": minor
---

`HarnessEvents` has a new `onAssignment(assignment, index)`: a run with assignments tells its listeners when each one opens, before the first model step on it, so a listener knows which piece of work every following step and tool call belongs to.
