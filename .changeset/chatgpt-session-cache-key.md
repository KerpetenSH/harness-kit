---
"@kerpetensh/harness-kit": minor
---

Each `AiSdkSession` makes one id for itself and the provider adapter decides how its requests carry it (`ProviderAdapter.sessionIdentity`). The ChatGPT plan adapter sends it on every request of the session, the final answer included, as `prompt_cache_key` and in the `session-id` and `thread-id` headers, as Codex does, so that the requests of a session can reach the prompt cache it wrote. The other providers send nothing new. The `final answer` log line now holds `cache_read_tokens` and `cache_write_tokens`, and the `model step` line `cache_write_tokens`.
