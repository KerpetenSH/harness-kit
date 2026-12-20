---
"@kerpetensh/harness-kit": patch
---

Allow notebook-backed harnesses to drain sequential `write_note` steps after `tool_call_budget` is reached (bounded against refused tool loops and idle loops), preserve drain state across compactions, and log budget-skipped tool calls as `tool call skipped`.
