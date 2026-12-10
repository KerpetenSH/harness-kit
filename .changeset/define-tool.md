---
"@kerpetensh/harness-kit": minor
---

Add `defineTool` and `defineCapability`: a tool and a capability defined without a class, for tools that are only known when the program starts, as a plugin or an MCP server brings them. Each gives the same class its decorator gives, so it goes into `@Harness({ tools })` and follows every rule of a decorated one. `defineTool` names its capabilities in `uses` and `optionalUses`, typed for `execute`, and takes a JSON Schema as `inputJsonSchema` in place of a Zod `input`. A tool name is now checked where the tool is defined: 1 to 64 letters, digits, `_` or `-`.
