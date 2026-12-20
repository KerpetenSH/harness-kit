---
"@kerpetensh/harness-kit": patch
---

Preserve `reasoning_content` across Chat Completions turns on OpenAI-compatible `base_url` endpoints (both JSON and SSE streaming) and merge cache markers with existing message `providerOptions` instead of overwriting them.
