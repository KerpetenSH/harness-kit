---
"@kerpetensh/harness-kit": minor
---

OpenRouter sessions keep their prompt cache more reliably.

- Every request of an OpenRouter session now carries the session's id in the `x-session-id` header. OpenRouter then sends all requests of the session to the same upstream provider from the first request on, so the cache the first request wrote is read by the next ones; before, OpenRouter waited for a first cache hit before it kept a session on one provider. Z.AI models also use the id as their cache key. The header is sent behind another base URL too, where a server that does not know it ignores it.
- On OpenRouter's own endpoint, a step that ran several tool calls marked every tool result for the cache, so an Anthropic model got more than its limit of four cache marks. Now only the last tool result carries the mark.
