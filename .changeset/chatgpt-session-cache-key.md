---
"@kerpetensh/harness-kit": minor
---

Sessions on the ChatGPT plan and on the OpenAI Responses API keep their prompt cache through to the final answer.

- Each `AiSdkSession` makes one id for itself and the provider adapter decides how its requests carry it (`ProviderAdapter.sessionIdentity`). The ChatGPT plan adapter sends it on every request of the session, the final answer included, as `prompt_cache_key` and in the `session-id` and `thread-id` headers, as Codex does, so that the requests of a session can reach the prompt cache it wrote. The other providers send nothing new.
- The final answer no longer changes the cached prefix. `SessionInput` has a new optional `output`, the schema of the final answer, and `HarnessBase` fills it. When the provider adapter's new `formatOnEveryCall` says so (the `chatgpt` provider, and `openai` on its default endpoint, the Responses API), every tool step sends the final answer's `text.format`, so the final call differs from a tool step only by its new messages and `tool_choice: "none"`. The model can still call tools on every step; a step that ends the tool phase now writes its text in the answer's format, and that text is still not taken as the answer. The final call, its schema check and its three tries are unchanged. Anthropic, OpenRouter and `openai` behind a `base_url` send the same requests as before. A custom `LlmAdapter` may ignore `output`.
- The `final answer` log line now holds `cache_read_tokens` and `cache_write_tokens`, and the `model step` line `cache_write_tokens`.
