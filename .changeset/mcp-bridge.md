---
"@kerpetensh/harness-kit": minor
---

Add the entry point `@kerpetensh/harness-kit/mcp`: `McpServer` connects to an MCP server, over a program it starts or over HTTP, and gives the server's tools as kit tools named `<name>_<tool>` under the permission `mcp:<name>`. A call is bounded by `timeoutMs` and takes the signal of the tool call; a call that fails, times out or finds the server gone is a tool error. `close()` ends the server's program, and a program's `stop()` does it too for a server whose tools it lists. The entry needs the new optional peer `@modelcontextprotocol/client`.
