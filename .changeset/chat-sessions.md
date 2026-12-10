---
"@kerpetensh/harness-kit": minor
---

Add what a chat program needs. `harness.runText(...)` answers in plain text without an `output` or a final call, and `harness.open(...)` gives a `Conversation` that answers message after message in one session and can be saved and resumed with `transcript()`. A run takes a `signal` that cancels it (new partial reason `cancelled`; a tool gets the signal as `context.signal`) and `events` for streamed text, tool calls and steps. `offTheClock(...)` keeps the time a person takes to approve a tool's work out of the run's deadlines. `createCli` takes a `defaultCommand`, commands can name `positionals`, and an interactive command reads lines with slash commands. `@Harness({ toolsByGrant: true })` hides a tool the run's permission group does not give instead of refusing the run, so one harness serves a plan and a build group; it is off unless the harness sets it. Code that lists every `PartialReason` must add `cancelled`.
