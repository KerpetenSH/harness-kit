# harness-kit

A small IoC framework for LLM harnesses, written in TypeScript for [Bun](https://bun.sh) on top of [`@asenajs/ioc`](https://github.com/AsenaJs/ioc). A harness is a model that works on one request with a set of tools. The kit gives each part of such a program a kind and a decorator: what reaches outside the program, what a model may call, what runs a model, and the steps of a command. The container builds the parts, and the kit checks when it starts that they fit: a harness must list every permission its tools use. In a run, a tool gets a capability only when the permission group of the run gives its permission.

It was built for [Kerpeten](https://github.com/KerpetenSH/kerpeten), a code review CLI.

## Install

```sh
bun add @kerpetensh/harness-kit @asenajs/ioc zod
```

`@asenajs/ioc` and `zod` are peer dependencies: your program imports them too, and both sides must use the same copy.

The model adapters are a second entry point, `@kerpetensh/harness-kit/ai-sdk`, built on the [AI SDK](https://ai-sdk.dev). It needs four more packages; the main entry works without them.

```sh
bun add ai @ai-sdk/anthropic @ai-sdk/openai @openrouter/ai-sdk-provider
```

MCP servers are a third entry point, `@kerpetensh/harness-kit/mcp`. It needs the MCP client, `bun add @modelcontextprotocol/client`.

The kit runs on Bun 1.4 or newer. Your `tsconfig.json` needs `"experimentalDecorators": true` and the Bun types (`@types/bun`).

When you compile your program to JavaScript with `tsc`, also set `"useDefineForClassFields": false`. With the default for `ES2022` and newer targets, `tsc` writes every declared field into the class, and a field written that way hides the getter that `@Use` puts there: the field reads `undefined`. Running the TypeScript files with Bun needs no such setting.

## The kinds

A class that does work is a component. A decorator marks it, the container builds it, and other classes take it through a field.

| Kind | Marked with | What it is |
|---|---|---|
| Capability | `@Capability({ name?, description?, permission?, scope? })` | Reaches outside the program: files, the network, another program (`ProcessCapability`, which kills a program that does not finish within its time limit, 5 minutes at most, can give the program an input on its standard input, and kills it when the `signal` of the run aborts: `collect(args, { timeoutMs, input, signal })`; with `killGroup: true` in its settings the kill reaches the programs that program started too). With `scope: "run"` it is built once per run. |
| Service | `@Service(name)` or `@Service({ scope: Scope.PROTOTYPE })` from `@asenajs/ioc` | Logic with no outside reach: singleton by default, or per-run with `Scope.PROTOTYPE`. |
| Tool | `@Tool({ name?, description, input })` | Something a model can call. `input` is a zod schema. |
| Harness | `@Harness({ name?, tools, permissions?, output?, finalizeRequest?, toolsByGrant? })`, `extends HarnessBase` | A model with tools on one request, with a typed final answer. Its step deadline also ends the wait for a tool call that is still running. |
| Workflow | `@Workflow({ name?, description, flow? / steps?, command? })`, `extends WorkflowBase` / `FlowWorkflowBase` | A workflow over one state, with branching/parallel `flow(...)` or `define()`. With a `command` it is a command of a CLI. |

A class takes another through a field:

- `@Inject(Class)` from `@asenajs/ioc` gives a singleton of the program.
- `@Use(Class, { optional?: true })` gives a capability or a run component in the run that is going on. A tool, a step or a run component declares it. A tool takes only capabilities that declare a permission, and only a tool's `@Use` is checked against the permission grant of the run.
- `@Use(runKey<T>("key"))` gives a run component a typed value of its run, which is a field of the workflow's input.

A workflow opens a run. The run has a permission grant, the workflow's input as its values, and one instance of each run component. Programs bootstrap via `HarnessApplication.create({ entries: [...] })` (which discovers tools, steps, `@Use`, and `@Inject` dependencies automatically) and `createCli(...)` for CLIs. `DataFence` wraps untrusted prompt sections in nonce-fenced blocks.

To run one harness over many jobs, a flow step builds a `HarnessPool` with `new`: at most `parallel` jobs at a time, one shared deadline, a result for every job in the order of the jobs, and the usage of all of them summed. A job that fails or starts too late gets an error result of its own and the others go on; a run component that cannot be built stops the pool.

To have one session do a long piece of work instead, a run with a notebook takes `assignments` and a `contextWindow` in its options:

```ts
const notes = new Notebook({ entry: findingSchema, holds: "one finding" });

const run = await harness.runWithNotes(
  request,
  { ...options, assignments: [{ text: partOne }, { text: partTwo }], contextWindow: 200_000 },
  notes,
);

run.assignments[1]?.keys.map((key) => notes.get(key));
```

The first assignment is sent with the context, and each later one when the model ended the one before. An assignment with `fresh: true` starts from the start of the session instead: the work before it is dropped without a summary, and the model sees the context, the assignment's `background` and its `text`.

Before a request that would not leave 15% of the context window free, the model writes a summary of its work, and the session goes on with the context, the open assignment and a checkpoint: the summary, and the last steps of the session as plain text. The harness says what the summary must keep with a `compaction` in the options, its instructions and the headings the summary is checked by; left out, the kit's own are used. A request the provider refuses as too long is answered the same way, with or without a `contextWindow`. The notebook is not part of the session, so its notes outlive every compaction.

A provider adapter of the `ai-sdk` entry point asks the provider for that size:

```ts
const contextWindow = await AiSdkAdapter.ADAPTERS.anthropic.contextWindow(settings, AbortSignal.timeout(30_000));
```

Anthropic's Models API and OpenRouter's model list say it. The OpenAI API has no such number, so its adapter gives `undefined` without a request, as does a model the answer does not hold; a request that fails throws.

A tool that is only known when the program starts, as a plugin or an MCP server brings it, is defined without a class:

```ts
const Greeter = defineCapability({ name: "greeter", permission: "demo:greet", scope: "run", create: (run) => new GreetingClient(run.get(language)) });

const GreetTool = defineTool({
  name: "demo_greet",
  description: "Greets someone.",
  input: z.strictObject({ name: z.string() }),
  uses: { greeter: Greeter },
  execute: (input, { uses }) => uses.greeter.greet(input.name),
});
```

`defineTool` gives a tool class and `defineCapability` a capability class, the same as the decorators do: the tool goes into `@Harness({ tools })`, and its `uses` and `optionalUses` follow the rules of `@Use`. `inputJsonSchema` takes a JSON Schema in place of `input`; it is converted once, and one that cannot be read throws where the tool is defined. The name of a defined tool is 1 to 64 letters, digits, `_` or `-`, and a definition with a part missing or of the wrong kind throws where it is defined. The class `defineCapability` gives is a token to list and to use: a use reads the object `create` returned, which is no instance of that class. `create` is not async.

Tools that are only known when the program starts go into a harness through a function, and their permissions into the groups through `with`:

```ts
@Harness({ tools: () => [...CORE_TOOLS, ...plugins.tools], toolsByGrant: true })
export class CodingHarness extends HarnessBase<Request, never> {
  protected instructions(): string {
    return "You are a coding agent.";
  }

  protected context(request: Request): string {
    return request.text;
  }
}

const groups = new PermissionGroupSet({ plan: ["files:read"], build: ["files:read", "files:write"] }).with({ build: ["mcp:jira"] });
```

The kit calls the function once, when the harness's tools are first read, which is at `HarnessApplication.create` at the latest: fill the list before that. The startup checks, the derived permissions and `toolsByGrant` see the added tools. The list is fixed at that read: a tool added to the source list later is not seen, and a function that reads its own harness's tools is refused. A tool name is unique in a program: two tools with one name stop the program at `create`, with an error that names both classes. `with` gives a new set and leaves the first as it was; a group the set does not have is refused unless `{ create: true }` is passed.

An interceptor stands around every tool call of a run, whoever wrote the tool:

```ts
const run = await harness.runText(request, {
  ...options,
  interceptors: [
    {
      name: "safety",
      before: (call) => (isDestructive(call.input) ? { deny: "destructive command blocked" } : { allow: true }),
      after: (_call, result) => ({ ...result, output: redact(result.output) }),
    },
  ],
});
```

Interceptors run in the order of the list. `before` answers `{ allow: true }`, `{ deny: text }` or `{ rewrite: input }`. The first deny ends the call: the tool does not run and the model reads the text as the tool's error. A rewritten input goes to the next interceptor and then to the tool, which checks it against its schema like any input. `after` gives the output the model is sent; the call keeps its id and name. A denied or rewritten call counts as a tool call and is logged with the interceptor's name and the input the model gave, never the rewritten one, which may hold what the interceptor added. A model adapter may refuse an input the tool's schema does not take before any interceptor sees it, so a rewrite does not repair such a call. Once a call is cancelled or out of time, no further interceptor and no tool is started for it. The time an interceptor takes counts against the run's deadlines unless it waits inside `offTheClock`. An interceptor that throws ends the run with its error. `run`, `runText`, `runWithNotes` and `open` take them; the tools of a notebook are not intercepted.

A run tells several listeners when `events` is a list. A listener that throws ends the run with its error; one marked `isolate`, as a plugin's is, gets a warning in the run's log instead and no further event of that run:

```ts
events: [display, { name: "audit", isolate: true, onToolEnd: (call, result) => audit.write(call, result) }],
```

A listener returns nothing; when one returns a promise that rejects, that counts as its throw: an isolated listener is dropped, and another ends the run at the next event.

Skills that ship as `SKILL.md` folders are read with the kit's directory source:

```ts
const library = new SkillLibrary({ sources: [new DirectorySkillSource({ origin: "plugin-git", path: skillsFolder })] });
```

Every folder directly in `path` that holds a `SKILL.md` is one skill, named as its folder. The source lists and reads regular files inside `path` only: a link inside it is not followed and a path that leaves it is refused. `path` itself may be a link. A skill that cannot be read is left out with its reason and the others still load. The library checks sizes, digests and the frontmatter as for any source.

An MCP server's tools become kit tools through the `mcp` entry point:

```ts
const jira = new McpServer({ name: "jira", transport: { command: "npx", args: ["-y", "jira-mcp"] }, timeoutMs: 30_000 });

await jira.connect();

plugins.tools.push(...jira.tools);
const groups = core.with({ build: [jira.permission] });
```

The tools are named `jira_<tool>` and need the permission `mcp:jira`, so the permission groups, `toolsByGrant` and the interceptors cover them like any tool. A name is cut at 64 characters and every character a tool name cannot hold becomes `_`; two tools that end up with one name stop `connect`. The server's name is a lowercase word of at most 32 characters. `transport` is a program the kit starts, or `{ url, headers }` for a server over HTTP. `timeoutMs` bounds the start as a whole, with every page of the tool list, and each call; a call takes the signal of the tool call, so a cancelled call tells the server. A result that holds data and other content, as an image, is given as `{ structuredContent, content }`. A call that fails, times out or finds the server gone is a tool error the model reads. A server that does not start makes `connect` throw an error that names it, with the end of the server's error output. A tool whose input schema cannot be read is left out and listed in `skipped`. `close()` ends the connection and the server's program, and a closed server does not connect again: build a new one. A program built with `HarnessApplication` closes in `stop()` a server whose tools one of its harnesses lists; close a server whose tools no harness lists yourself, and give one server to one program. `listed` holds the tools as the server lists them, with its own names, descriptions and input schemas, for a program that learns its servers after it started and calls a tool by name with `call(tool, input, signal)`. `call` checks no permission, unlike the tools of `tools`: a program that calls it directly gates the call itself. A server that declares no tools connects with none.

A connected server's skills, under the MCP Skills extension, are a skill source too:

```ts
const acme = new McpServer({ name: "acme", transport: { url, headers: { Authorization: `Bearer ${token}` } } });

await acme.connect();

const library = new SkillLibrary({ sources: [repo, acme.skillSource()] });

await library.open();
```

The source's `origin` is the server's name, so a skill of the server has the id `acme:<path>`, its path from the skill's `skill://<path>/SKILL.md` URI. A server that does not declare the extension lists no skill and is no failure. The source lists every page with `skills/list`, each request within `timeoutMs`, and reads a file with `resources/read`; the MCP client checks its size, its digest and, for a `SKILL.md`, its frontmatter against the listing before the library checks them again, and a file that fails is not given. Left out with their reasons are an entry the MCP client refuses, a skill whose resources are dynamic, whose files cannot be checked, and a skill whose URI is not a `skill://` URI; `skills/get` and directory reads are not used. A failure names the server, the skill and the file and holds no header value and no URL of the transport. A read on a closed server says that the server is not running.

The permission model gates what a tool may use; it is not a sandbox. A plugin that runs inside the program, as a module that defines tools, interceptors or listeners, runs with everything the program can do, whatever its tools declare. Load only plugins you trust that way, and run an extension you do not trust as an MCP server, outside the program: there the permission groups and the interceptors stand between it and the model. A server the kit starts is still a program of the same user, and the kit does not sandbox it; run one you do not trust in a container or on another machine and reach it over HTTP.

The doc comments in the source are the reference.

## Tools for one run

A harness lists its tools in `@Harness({ tools })`, and that list is fixed when the application is built. A program that learns some tools only after it started, as from a config file read inside the flow, gives them to one run instead:

```ts
const acme = new McpServer({ name: "acme", transport: { url, headers } });

await acme.connect();

await reviewer.run(request, { ...options, tools: acme.tools });
```

`acme.tool("search_docs")` gives one tool by the name the server lists it under, so a run that may use only some of them takes `tools: ["search_docs", "get_page"].map((name) => acme.tool(name))`. A name the server does not list, or a tool it left out in `skipped`, throws. The tools still need the permission `mcp:acme`. No harness lists them, so the application does not close the server: close it yourself.

A program can make its own tool classes at run time too:

```ts
const tool = defineTool({
  name: "acme_search_docs",
  description,
  inputJsonSchema,
  uses: { calls: McpCalls },
  execute: (input, { uses, signal }) => uses.calls.call("acme", "search_docs", input, signal),
});

await reviewer.run(request, { ...options, tools: [tool] });
```

`McpCalls` is an ordinary capability of the program, registered in the container; the tool class is registered nowhere. A capability made with `defineCapability` that the container does not hold is built from its `create` in each run that needs it.

`run`, `runText`, `runWithNotes` and `open` take `tools`; a conversation takes them once, at `open`, and keeps them over all its turns. The model is offered the harness's own tools first, then these in their order, for that run only: the next run without them does not offer them, and two runs at the same time do not see each other's. The run checks them before the first model call, as the application checks the own tools at its start, with an error that names the harness and the tool: a class that is no tool, a name an own tool, a notebook tool or another of them has, a capability that is no `@Capability` or declares no permission, a required capability the permission group does not give, a capability the run can neither build nor was given, and one whose name the container gave another class. A run tool is made with `new`, so a class with `@Inject` fields is refused: take capabilities with `uses` or `@Use`, or make the tool with `defineTool`. In a harness with `toolsByGrant` a tool the group does not give is hidden instead, never made, and named in the run's log, as an own tool is; an optional capability the group does not give reads `undefined`.

The list is built once, when the run starts, and does not change during the run. `HarnessRegistry`, the flow plan and the startup checks know the own tools only, and a workflow's `admit` gets no gap of these.

## An example

A program that has a model read a text file and summarize it. Every file below is in [`examples/summary`](examples/summary), and the tests run it.

A capability is the kind of class that reaches outside the program. This one reads a file. It belongs to one run (`scope: "run"`) and reads the one file the run is about: `@Use(runKey<string>("path"))` gives it the typed `path` of the workflow's input. The model cannot name another file.

`examples/summary/TextFile.ts`

```ts
import { Capability, runKey, Use } from "@kerpetensh/harness-kit";

@Capability({
  description: "Reads the text file the run is about.",
  permission: "files:read",
  scope: "run",
})
export class TextFile {
  @Use(runKey<string>("path"))
  private readonly path!: string;

  public read(): Promise<string> {
    return Bun.file(this.path).text();
  }
}
```

The zod schemas: what the tool takes and what the harness answers.

`examples/summary/schemas/summary-schema.ts`

```ts
import { z } from "zod";

export const readFileInput = z.strictObject({});

export const summaryOutput = z.strictObject({ summary: z.string() });
```

The types. `SummaryInput` is the input of the workflow.

`examples/summary/types/summary.ts`

```ts
import type { HarnessLogger, LlmAdapter } from "@kerpetensh/harness-kit";
import type { z } from "zod";
import type { summaryOutput } from "../schemas/summary-schema";

export type Summary = z.infer<typeof summaryOutput>;

export interface SummaryInput {
  readonly path: string;
  readonly llm: LlmAdapter;
  readonly log: HarnessLogger;
}
```

A tool the model can call. It takes the capability with `@Use`; the kit checks the input against the schema before `execute` runs and derives its tool name (`read_file`) from the class name.

`examples/summary/ReadFileTool.ts`

```ts
import { Tool, Use } from "@kerpetensh/harness-kit";
import { readFileInput } from "./schemas/summary-schema";
import { TextFile } from "./TextFile";

@Tool({ description: "Returns the text of the file to summarize.", input: readFileInput })
export class ReadFileTool {
  @Use(TextFile)
  private readonly file!: TextFile;

  public execute(): Promise<string> {
    return this.file.read();
  }
}
```

A harness: a model with tools on one request. Its permissions are derived automatically from its tools unless locked explicitly.

`examples/summary/SummaryHarness.ts`

```ts
import { Harness, HarnessBase } from "@kerpetensh/harness-kit";
import { ReadFileTool } from "./ReadFileTool";
import { summaryOutput } from "./schemas/summary-schema";
import type { Summary } from "./types/summary";

@Harness({
  tools: [ReadFileTool],
  output: summaryOutput,
  finalizeRequest: "Give the summary now.",
})
export class SummaryHarness extends HarnessBase<string, Summary> {
  protected instructions(): string {
    return "Read the file with read_file, then summarize it in one sentence.";
  }

  protected context(path: string): string {
    return `The file is ${path}.`;
  }
}
```

A workflow: defines a typed `flow(...)` over the input and runs the harness.

`examples/summary/SummaryWorkflow.ts`

```ts
import { Inject } from "@asenajs/ioc";
import { flow, Workflow, WorkflowBase } from "@kerpetensh/harness-kit";
import { SummaryHarness } from "./SummaryHarness";
import type { SummaryInput } from "./types/summary";

@Workflow({ description: "Summarizes a text file." })
export class SummaryWorkflow extends WorkflowBase<SummaryInput, SummaryInput, string> {
  @Inject(SummaryHarness)
  private readonly harness!: SummaryHarness;

  protected override define() {
    return flow<SummaryInput, string>()
      .step("summarize", async (state) => {
        const deadline = Date.now() + 60_000;

        const run = await this.harness.run(state.path, {
          llm: state.llm,
          limits: { maxToolCalls: 5, stepDeadline: deadline, finalizeDeadline: deadline + 30_000 },
          now: Date.now,
          log: state.log,
        });

        if (run.value === undefined) throw new Error(`the model gave no summary: ${run.error ?? run.partialReason}`);

        return { summary: run.value.summary };
      })
      .finish((state) => state.summary);
  }
}
```

The program: it passes its root `entries`, starts the container and runs the workflow.

`examples/summary/summary-utils.ts`

```ts
import { HarnessApplication } from "@kerpetensh/harness-kit";
import { SummaryWorkflow } from "./SummaryWorkflow";
import type { SummaryInput } from "./types/summary";

export async function summarize(input: SummaryInput): Promise<string> {
  const app = await HarnessApplication.create({
    entries: [SummaryWorkflow],
  });

  await app.start();

  try {
    const workflow = await app.resolve(SummaryWorkflow);

    return await workflow.run(input);
  } finally {
    await app.stop();
  }
}
```

`summarize` takes the path, a model adapter and a logger. An adapter is any object with the `LlmAdapter` interface. `AiSdkAdapter.fromSettings` from `@kerpetensh/harness-kit/ai-sdk` builds one for Anthropic, OpenAI or OpenRouter from a provider, a model name and an API key.

## Development

```sh
bun install
bun run check
bun run build
bun run smoke
```

`check` runs the linter, the compiler, the tests and the style checks. `build` writes `dist`. `smoke` packs the package, installs the tarball into new projects and runs both entry points there. `bun run format` fixes formatting and blank lines.

A pull request that changes what a user of the package gets adds a changeset: see [.changeset/README.md](.changeset/README.md). [RELEASING.md](RELEASING.md) tells how a version gets to npm.

## License

MIT
