---
"@kerpetensh/harness-kit": minor
---

A harness takes its tools from a function, `@Harness({ tools: () => [...] })`, for tools that are only known when the program starts; the kit calls it once, when the tools are first read. `PermissionGroupSet.with(...)` gives a new set with permissions added to its groups, and to new groups with `{ create: true }`. Two tools with one name now stop the program at `HarnessApplication.create` with a `WiringError` that names both classes, and the startup check names both too.
