---
"@kerpetensh/harness-kit": minor
---

An MCP server gives its skills as a skill source: `McpServer.skillSource()` is a `SkillSource` whose origin is the server's name, so a `SkillLibrary` lists and reads the skills a server serves under the MCP Skills extension. The MCP client checks every file against the listing before the library checks it again. A server without the extension lists no skill; a dynamic skill and a skill whose URI is not a `skill://` URI are left out with their reasons. `McpServer.listed` gives the tools as the server lists them, for a program that calls a tool by name.
