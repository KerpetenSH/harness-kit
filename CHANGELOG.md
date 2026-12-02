# @kerpetensh/harness-kit

## 0.5.0

### Minor Changes

- 6837e07: OpenAI on its own endpoint now sets up the prompt cache by model. GPT-5.6 and later models get a cache breakpoint at the end of the system message on every request, so parallel sessions that share the system text and tools read that prefix from the cache, and they send no `prompt_cache_key`. Earlier models send the session's id as `prompt_cache_key` on every request of the session, so its requests reach the cache they wrote. An OpenAI-compatible server behind another base URL gets no new field. `ProviderAdapter.sessionIdentity` now also gets the model settings.
- a7e03f3: OpenRouter sessions keep their prompt cache more reliably.
  
  - Every request of an OpenRouter session now carries the session's id in the `x-session-id` header. OpenRouter then sends all requests of the session to the same upstream provider from the first request on, so the cache the first request wrote is read by the next ones; before, OpenRouter waited for a first cache hit before it kept a session on one provider. Z.AI models also use the id as their cache key. The header is sent behind another base URL too, where a server that does not know it ignores it.
  - On OpenRouter's own endpoint, a step that ran several tool calls marked every tool result for the cache, so an Anthropic model got more than its limit of four cache marks. Now only the last tool result carries the mark.

## 0.4.0

### Minor Changes

- b1035c1: Sessions on the ChatGPT plan and on the OpenAI Responses API keep their prompt cache through to the final answer, and usually need no separate final call.
  
  - Each `AiSdkSession` makes one id for itself and the provider adapter decides how its requests carry it (`ProviderAdapter.sessionIdentity`). The ChatGPT plan adapter sends it on every request of the session, the final answer included, as `prompt_cache_key` and in the `session-id` and `thread-id` headers, as Codex does, so that the requests of a session can reach the prompt cache it wrote. The other providers send nothing new.
  - The final answer no longer changes the cached prefix. `SessionInput` has a new optional `output`, the schema of the final answer, and `HarnessBase` fills it. When the provider adapter's new `formatOnEveryCall` says so (the `chatgpt` provider, and `openai` on its default endpoint, the Responses API), every tool step sends the final answer's `text.format`, so the final call differs from a tool step only by its new messages and `tool_choice: "none"`. The model can still call tools on every step. Anthropic, OpenRouter and `openai` behind a `base_url` send the same requests as before. A custom `LlmAdapter` may ignore `output`.
  - The model no longer writes its answer twice on those providers. When the model ends the tool phase by writing text instead of calling a tool, that text is now in the answer's format, and `HarnessBase` checks it against the harness's `output` exactly as it checks a final answer. When it fits, it is the answer and no final call is made (`finalizeRequest` is not sent). When it does not fit, the info line `closing step is no answer` names the error and the final call is made as before, with its three tries. When the tool phase ended at the tool call budget, the time budget or a model error, the final call is made as before. A session offers this through the new method `LlmSession.closingAnswer`, which is required: a hand-written session that never offers a closing answer returns `undefined` from it, and a session that wraps another (for example to record usage) must forward it to the session it wraps. `HarnessBase` refuses a session without the method before the first model call, so a wrapper cannot lose the closing answer without notice.
  - The `final answer` log line now holds `source` (`closing_step` or `final_call`), `cache_read_tokens` and `cache_write_tokens`, and the `model step` line `cache_write_tokens`. For `closing_step` the line shows `attempts: 1` and the usage of the closing step; the run's usage counts that step once, as a model step.

## 0.3.0

### Minor Changes

- 5767e31: `HarnessPool` runs one piece of work, such as a harness call, over a list of jobs: at most `parallel` at a time, one shared deadline, a result for every job in their order and the usage of all jobs summed. A job that throws or starts too late gets a result of its own while the others go on; a stop probe, such as a provider that refuses every further request, skips the jobs left, and a run component that cannot be built stops the pool with the build's error.

## 0.2.0

### Minor Changes

- c3fbb68: `collect` and `stream` of `ProcessCapability` take an optional `input`, which the started program reads from its standard input. A long text can so reach a program without being one of its arguments.
