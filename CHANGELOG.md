# @kerpetensh/harness-kit

## 1.4.0

### Minor Changes

- 95060c3: `HarnessEvents` has a new `onAssignment(assignment, index)`: a run with assignments tells its listeners when each one opens, before the first model step on it, so a listener knows which piece of work every following step and tool call belongs to.

## 1.3.2

### Patch Changes

- 38b7755: Allow notebook-backed harnesses to drain sequential `write_note` steps after `tool_call_budget` is reached (bounded against refused tool loops and idle loops), preserve drain state across compactions, and log budget-skipped tool calls as `tool call skipped`.

## 1.3.1

### Patch Changes

- c5d7148: Preserve `reasoning_content` across Chat Completions turns on OpenAI-compatible `base_url` endpoints (both JSON and SSE streaming) and merge cache markers with existing message `providerOptions` instead of overwriting them.

## 1.3.0

### Minor Changes

- 03f9cde: An MCP server gives its skills as a skill source: `McpServer.skillSource()` is a `SkillSource` whose origin is the server's name, so a `SkillLibrary` lists and reads the skills a server serves under the MCP Skills extension. The MCP client checks every file against the listing before the library checks it again. A server without the extension lists no skill; a dynamic skill and a skill whose URI is not a `skill://` URI are left out with their reasons. `McpServer.listed` gives the tools as the server lists them, for a program that calls a tool by name.
- 1529e48: A harness run takes tools for that run alone: `run`, `runText`, `runWithNotes` and `open` take `tools` in their options, for tools a program learns only after it started, such as the tools of an MCP server: `harness.run(request, { ...options, tools: server.tools })`. The model is offered them after the harness's own tools; their names, permissions and capabilities are checked before the first model call. `McpServer.tool(name)` gives one tool by the name the server lists it under. A run builds a capability made with `defineCapability` that the container does not hold from its `create`.

## 1.2.0

### Minor Changes

- 0bda979: A program started by `ProcessCapability` stops on a signal. `collect(args, { timeoutMs, input, signal })` and `stream(args, take, { timeoutMs, input, signal })` take their options as an object; when the signal aborts, the program is killed: `stream` reports `{ kind: "cancelled" }` and `collect` throws the new `ProcessCancelledError`. A tool passes the `signal` of its context, so a cancelled run leaves no command running. With `killGroup: true` in `processSettings()` the program starts in a process group of its own, and the kill, on a signal and at the time limit, reaches the programs it started too. The positional forms `collect(args, timeoutMs, input)` and `stream(args, take, timeoutMs, input)` work as before.
  
  `ProcessOutcome` has the new kind `cancelled`: a `switch` over every kind needs a case for it.

## 1.1.0

### Minor Changes

- c555ffe: Add what a chat program needs. `harness.runText(...)` answers in plain text without an `output` or a final call, and `harness.open(...)` gives a `Conversation` that answers message after message in one session and can be saved and resumed with `transcript()`. A run takes a `signal` that cancels it (new partial reason `cancelled`; a tool gets the signal as `context.signal`) and `events` for streamed text, tool calls and steps. `offTheClock(...)` keeps the time a person takes to approve a tool's work out of the run's deadlines. `createCli` takes a `defaultCommand`, commands can name `positionals`, and an interactive command reads lines with slash commands. `@Harness({ toolsByGrant: true })` hides a tool the run's permission group does not give instead of refusing the run, so one harness serves a plan and a build group; it is off unless the harness sets it. Code that lists every `PartialReason` must add `cancelled`.
- bdecf24: Add `defineTool` and `defineCapability`: a tool and a capability defined without a class, for tools that are only known when the program starts, as a plugin or an MCP server brings them. Each gives the same class its decorator gives, so it goes into `@Harness({ tools })` and follows every rule of a decorated one. `defineTool` names its capabilities in `uses` and `optionalUses`, typed for `execute`, and takes a JSON Schema as `inputJsonSchema` in place of a Zod `input`. The name of a defined tool is 1 to 64 letters, digits, `_` or `-`; `@Tool` takes the names it took before.
- 839d10c: Add `DirectorySkillSource`, a skill source over a folder on disk: every folder directly in it that holds a `SKILL.md` is one skill. It lists and reads regular files inside the folder only, follows no link in it, refuses a path that leaves it, and its messages name paths inside the folder only.
- 1880488: `events` takes a list of listeners as well as one: each is told every event, in the order of the list. A listener with `isolate: true` that throws no longer ends the run: a warning in the run's log names it (by its `name`), and it gets no further event of that run. A listener without the mark ends the run with its error, as before.
- a8d4ae6: Add the entry point `@kerpetensh/harness-kit/mcp`: `McpServer` connects to an MCP server, over a program it starts or over HTTP, and gives the server's tools as kit tools named `<name>_<tool>` under the permission `mcp:<name>`. A call is bounded by `timeoutMs` and takes the signal of the tool call; a call that fails, times out or finds the server gone is a tool error. `close()` ends the server's program, and a program's `stop()` does it too for a server whose tools it lists. The entry needs the new optional peer `@modelcontextprotocol/client`.
- 512ad8e: A harness takes its tools from a function, `@Harness({ tools: () => [...] })`, for tools that are only known when the program starts; the kit calls it once, when the tools are first read, and keeps that list. `HarnessDeclaration` stays as it was; the form with a function is `StartupHarnessDeclaration`. `PermissionGroupSet.with(...)` gives a new set with permissions added to its groups, and to new groups with `{ create: true }`. Two tools with one name now stop the program at `HarnessApplication.create` with a `WiringError` that names both classes, and the startup check names both too.
- 8776a59: Add tool call interceptors: `interceptors` in the options of `run`, `runText`, `runWithNotes` and `open`. An interceptor's `before` lets a call run, refuses it with a text the model reads, or gives it another input, which the tool checks against its schema; its `after` gives what the model is sent. They run in order and the first deny wins. A denied or rewritten call counts in `toolCalls` and is logged with the interceptor's name, and time an interceptor waits inside `offTheClock` is kept out of the deadlines.

## 1.0.0

### Major Changes

- 70469d9: Simplify decorators and base classes: remove `@Context` / `ContextBase` (replaced by `DataFence`), `CapabilityBase`, `@OnFlowStart` / `FlowHooks` (replaced by `@OnStart()`), `@RunValue` (replaced by `runKey<T>` + `@Use`), `@RunService` (replaced by `@Service({ scope: Scope.PROTOTYPE })`), `@FlowStep` / `FlowStepBase` (replaced by `@Service()` + `StepContext` and `flow()`), and `@CLI` / `CliBase` (replaced by `createCli`); add auto-derived component names, optional derived `@Harness` permissions with `output`/`finalizeRequest` in spec, `@Workflow.define()`, `HarnessApplication` `entries` auto-discovery, and typed `override()`.
  
  `@OnStart()` is no drop-in for `@OnFlowStart`: it runs once, when the run first builds the component, which is when the first step or tool that takes it is made ready, and no longer before the first step of every workflow that reaches it. Work that must happen before the first step belongs in a step of its own.

## 0.9.0

### Minor Changes

- 9eb7632: Add modular, typesafe branching workflows (`flow`, `fragment`, `condition`, `selector`, `FlowBuilder`, `FlowWorkflowBase`, `FlowTree`, `FlowRunner`) with full support for conditional branches, exhaustive `match`/`choose`, parallel fan-out, bounded `loop` and `forEach`, `try`/`retry`, `derive`, `use` fragments, and compile-time checks alongside existing `steps` workflows.

## 0.8.0

### Minor Changes

- c2540ff: One session can do a long piece of work: a run with a notebook takes assignments, and a run that knows the model's context window compacts its session.
  
  ```ts
  const run = await harness.runWithNotes(
    request,
    { ...options, assignments: [{ text: partOne }, { text: partTwo }], contextWindow: 200_000 },
    notes,
  );
  
  run.assignments[1]?.keys.map((key) => notes.get(key));
  ```
  
  - **Assignments.** `HarnessOptions.assignments` is the work of the run, one user message after the other. The first is sent with the context, and each later one when the one before it ended: the model replied without a tool call, its tool call budget was used up, or, for an assignment with a `key`, the notebook got a note under that key. A `background` is a longer text that assignments in a row share; it is sent once. `maxToolCalls` now holds for each assignment of such a run. `HarnessRun.assignments` says how each assignment ended, how many tool calls and model steps it took, and which notes were written in it. The `key` of an assignment is its own: while another assignment is open, a notebook call that writes or removes a note under it is refused with an error the model reads. An assignment's `log` fields are on every log line the run writes while that assignment is open.
  - **Fresh assignments.** An assignment with `fresh: true` starts from the start of the session: every message after the context is dropped without a summary and without a model call, and the model sees the context, the assignment's `background` and its `text`. Use it for pieces of work that must not lean on each other; each one reads the context and a shared background from the prompt cache.
  - **Compaction.** With `HarnessOptions.contextWindow`, the size of the model's context window in tokens, the harness compacts the session before it is full. After every model step it takes the size of the session from the step's token counts and the tool results the step has not seen, counted at three characters a token (`ContextGauge`). When the next request, or the next assignment, would not leave the reserve free (15% of the window, and at least 16 000 tokens from a window of 32 000), the model writes a summary in a call that sees the whole session unchanged, so the call reads the session from the prompt cache. The session goes on with the context, the background of the open assignment, the assignment and a checkpoint: what the harness knows by itself, the summary, and the last steps of the session as plain text, at most 30 000 characters (`SessionCompactor`). A second compaction asks for a new summary made from the checkpoint and the work since. `HarnessRun.compactions` counts them.
  - **What a harness keeps.** `HarnessOptions.compaction` is a `Compaction`: the `instructions` the model writes the summary by, the `headings` a summary must hold, and `facts`, a text the harness writes itself for every checkpoint. A summary without any of the headings is asked for once more and then counts as failed. Left out, the kit's own four headings are used (`SessionCompactor.DEFAULT`), and a run with a notebook puts the list of its notes in the checkpoint.
  - **A request that is too long.** A model step the provider refuses as too long is answered with a compaction, with or without a `contextWindow`, and the step is made again. The summary request then sends the part after the stable start as a text record that is shortened to 85%, 70%, 50% and 35% of the session, one after the other while the provider still refuses it: old tool results are cut, then left out, then the oldest steps go. A compaction that gives no checkpoint, a session that does not leave the reserve free right after a compaction, and a second refusal right after one end the run with `model_error` and an error that says which. `ToolPhaseOutcome` and `SummaryOutcome` have the new failure kind `context_overflow` for such a refusal, and `isContextOverflow` of the AI SDK entry tells whether an error is one.
  - **The stable start.** The background of an assignment is the stable start of its session: `AiSdkSession` keeps a prompt cache mark at its end, beside the marks on the instructions, the context and the newest message, so a request after a compaction or after a fresh assignment reads the background from the cache.
  - **The size from the provider.** `ProviderAdapter.contextWindow(settings, signal)` asks the provider's API for the size of the model's context window: Anthropic's Models API (`max_input_tokens`) and OpenRouter's model list (`context_length`) say it. The OpenAI adapter and the ChatGPT adapter give `undefined` without a request, as does a model the answer does not hold. A request that fails throws.
  - **Sessions.** `LlmSession` has four new optional methods, `send`, `summarize`, `restart` and `recent`, and `AiSdkSession` has them. A hand-written session works as before without them. A run with assignments or a context window is refused before the first model call when its session lacks them, so a session that wraps another must forward them.
  - `HarnessRun` has two new fields, `assignments` and `compactions`. Code that builds a `HarnessRun` by hand, such as a test double, must give them.

## 0.7.0

### Minor Changes

- cbd38e5: The kit reads skills in the Agent Skills format (`SKILL.md`). A program writes a `SkillSource` for each place its skills come from, builds a `SkillLibrary` over them, puts the library's list into the model's context and reads files through it from a tool of its own.
  
  ```ts
  const library = new SkillLibrary({ sources: [repoSkills, orgSkills] });
  
  await library.open();
  
  const { text, leftOut } = library.catalog();
  const body = await library.readText("repo:error-handling");
  const codes = await library.readText("repo:error-handling", "references/codes.md");
  ```
  
  A source lists its skills once and reads one whole file at a time. The library gives every skill the id `<origin>:<path>`, keeps what it read for the run, checks every file against the size and digest of its listing and closes a skill whose file fails. `skillFrontmatter` reads the name and description of a `SKILL.md`, and `skillDigest` gives the digest of a file. Nothing in a skill is run.

## 0.6.0

### Minor Changes

- 688ff97: A harness run can give the model a notebook: the model writes its answer into it while it works, and no final call is made.
  
  ```ts
  const notes = new Notebook({ entry: findingSchema, holds: "one finding you have confirmed" });
  const run = await harness.runWithNotes(request, options, notes);
  const findings = run.value ?? [];
  ```
  
  - New `Notebook<Note>`: a key-value store for one run. `entry` is the schema of one note, `holds` says what one note is, `capacity` is the largest number of notes and `label` gives the line `list_notes` shows beside a key. The caller reads it with `values()`, `keys()`, `get(key)`, `has(key)` and `size`.
  - New `HarnessBase.runWithNotes(request, options, notebook)`. The model gets three tools under fixed names beside the harness's own: `write_note` (a key and a note; a key that already holds a note gets the new one in its place), `list_notes` and `remove_note`. A note that does not fit `entry` is refused to the model with the schema error.
  - Such a run sends no answer format on any call and asks for no closing answer or final call. Every request of the session differs from the one before only by its new messages, so the whole prefix stays in the provider's prompt cache, and the model can write plain text next to its tool calls.
  - A call of a notebook tool takes nothing from the tool call budget and still runs after the budget is used up. When the tool call budget runs out, the model gets one more step in which only the notebook tools run.
  - A notebook that is full ends the run after the model step that filled it, with no further model call, so a harness that wants one note, such as a verdict, does not pay for a closing reply.
  - A reply that runs into the output limit before the model called a tool or finished it does not end such a run as if the model had ended it: the run has the partial reason `model_error` and the error `the model's reply was cut off at its output limit before it ended the run`, and logs `model step cut off`. `ToolPhaseOutcome` has the new optional `cutOff` for this.
  - `runWithNotes` returns a `HarnessRun` like `run`: its `value` is the notes in the notebook at the end, an empty list for an empty notebook. Whether they are enough is for the caller to judge.
  - A harness with a tool of its own named like a notebook tool is refused before the first model call.
  - `output` and `finalizeRequest` of `HarnessBase` are optional: a harness that is only run with a notebook leaves both out, and `run` refuses such a harness before the first model call. A harness that declares them now writes `protected override readonly`.
  - `run` works as before.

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
