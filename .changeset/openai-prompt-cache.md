---
"@kerpetensh/harness-kit": minor
---

OpenAI on its own endpoint now sets up the prompt cache by model. GPT-5.6 and later models get a cache breakpoint at the end of the system message on every request, so parallel sessions that share the system text and tools read that prefix from the cache, and they send no `prompt_cache_key`. Earlier models send the session's id as `prompt_cache_key` on every request of the session, so its requests reach the cache they wrote. An OpenAI-compatible server behind another base URL gets no new field. `ProviderAdapter.sessionIdentity` now also gets the model settings.
