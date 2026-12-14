---
"@kerpetensh/harness-kit": minor
---

A harness run takes tools for that run alone: `run`, `runText`, `runWithNotes` and `open` take `tools` in their options, for tools a program learns only after it started, such as the tools of an MCP server: `harness.run(request, { ...options, tools: server.tools })`. The model is offered them after the harness's own tools; their names, permissions and capabilities are checked before the first model call. `McpServer.tool(name)` gives one tool by the name the server lists it under. A run builds a capability made with `defineCapability` that the container does not hold from its `create`.
