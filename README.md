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

The kit runs on Bun 1.4 or newer. Your `tsconfig.json` needs `"experimentalDecorators": true` and the Bun types (`@types/bun`).

When you compile your program to JavaScript with `tsc`, also set `"useDefineForClassFields": false`. With the default for `ES2022` and newer targets, `tsc` writes every declared field into the class, and a field written that way hides the getter that `@Use` and `@RunValue` put there: the field reads `undefined`. Running the TypeScript files with Bun needs no such setting.

## The kinds

A class that does work is a component. A decorator marks it, the container builds it, and other classes take it through a field.

| Kind | Marked with | What it is |
|---|---|---|
| Capability | `@Capability({ name, description, permission?, scope? })`, `extends CapabilityBase` | Reaches outside the program: files, the network, another program (`ProcessCapability`, which kills a program that does not finish within its time limit, 5 minutes at most, and can give the program an input on its standard input). With `scope: "run"` it is built once per run. |
| Service | `@Service(name)` from `@asenajs/ioc` | Logic with no outside reach, one instance for the program. |
| Run service | `@RunService(name)` | Logic or state that belongs to one run. |
| Tool | `@Tool({ name, description, input })` | Something a model can call. `input` is a zod schema. |
| Harness | `@Harness({ name, tools, permissions })`, `extends HarnessBase` | A model with tools on one request, with a typed final answer. Its step deadline also ends the wait for a tool call that is still running. |
| Context | `@Context({ ...limits })`, `extends ContextBase` | The text a harness sends to the model. It is no component: the harness builds it with `new`. |
| Flow step | `@FlowStep({ name, description })`, `extends FlowStepBase` | One step of a workflow. It reads the state so far and adds fields to it. |
| Workflow | `@Workflow({ name, description, steps, command? })`, `extends WorkflowBase` | A chain of flow steps over one state. With a `command` it is a command of a CLI. |
| CLI | `@CLI({ name, version, commands })`, `extends CliBase` | A command-line program whose commands are workflows. |

A class takes another through a field:

- `@Inject(Class)` from `@asenajs/ioc` gives a singleton of the program.
- `@Use(Class)` gives a capability or a run component in the run that is going on. A tool, a flow step or a run component declares it. A tool takes only capabilities that declare a permission, and only a tool's `@Use` is checked against the permission grant of the run.
- `@RunValue(key)` gives a run component a value of its run, which is a field of the workflow's input.

A workflow opens a run. The run has a permission grant, the workflow's input as its values, and one instance of each run component.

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

The doc comments in the source are the reference.

## An example

A program that has a model read a text file and summarize it. Every file below is in [`examples/summary`](examples/summary), and the tests run it.

A capability is the kind of class that reaches outside the program. This one reads a file. It belongs to one run (`scope: "run"`) and reads the one file the run is about: `@RunValue("path")` gives it the `path` of the workflow's input. The model cannot name another file.

`examples/summary/TextFile.ts`

```ts
import { Capability, CapabilityBase, RunValue } from "@kerpetensh/harness-kit";

@Capability({
  name: "text-file",
  description: "Reads the text file the run is about.",
  permission: "files:read",
  scope: "run",
})
export class TextFile extends CapabilityBase {
  @RunValue("path")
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

A tool the model can call. It takes the capability with `@Use`; the kit checks the input against the schema before `execute` runs. The tool takes no input, so the model chooses when to read, not what.

`examples/summary/ReadFileTool.ts`

```ts
import { Tool, Use } from "@kerpetensh/harness-kit";
import { readFileInput } from "./schemas/summary-schema";
import { TextFile } from "./TextFile";

@Tool({ name: "read_file", description: "Returns the text of the file to summarize.", input: readFileInput })
export class ReadFileTool {
  @Use(TextFile)
  private readonly file!: TextFile;

  public execute(): Promise<string> {
    return this.file.read();
  }
}
```

A harness: a model with tools on one request. It lists the permissions its tools use.

`examples/summary/SummaryHarness.ts`

```ts
import { Harness, HarnessBase } from "@kerpetensh/harness-kit";
import { ReadFileTool } from "./ReadFileTool";
import { summaryOutput } from "./schemas/summary-schema";
import type { Summary } from "./types/summary";

@Harness({ name: "summary", tools: [ReadFileTool], permissions: ["files:read"] })
export class SummaryHarness extends HarnessBase<string, Summary> {
  protected override readonly output = summaryOutput;
  protected override readonly finalizeRequest = "Give the summary now.";

  protected instructions(): string {
    return "Read the file with read_file, then summarize it in one sentence.";
  }

  protected context(path: string): string {
    return `The file is ${path}.`;
  }
}
```

A flow step. It takes the harness with `@Inject` and returns the fields it adds to the state.

`examples/summary/SummaryStep.ts`

```ts
import { Inject } from "@asenajs/ioc";
import { FlowStep, FlowStepBase } from "@kerpetensh/harness-kit";
import { SummaryHarness } from "./SummaryHarness";
import type { SummaryInput } from "./types/summary";

@FlowStep({ name: "summarize", description: "Has the model read the file and summarize it." })
export class SummaryStep extends FlowStepBase {
  @Inject(SummaryHarness)
  private readonly harness!: SummaryHarness;

  public async execute(state: SummaryInput) {
    const deadline = Date.now() + 60_000;

    const run = await this.harness.run(state.path, {
      llm: state.llm,
      limits: { maxToolCalls: 5, stepDeadline: deadline, finalizeDeadline: deadline + 30_000 },
      now: Date.now,
      log: state.log,
    });

    if (run.value === undefined) throw new Error(`the model gave no summary: ${run.error ?? run.partialReason}`);

    return { summary: run.value.summary };
  }
}
```

A workflow: the flow steps in order, and the result built from the final state. The compiler checks that each step finds the fields it reads.

`examples/summary/SummaryWorkflow.ts`

```ts
import { type After, Workflow, WorkflowBase } from "@kerpetensh/harness-kit";
import { SummaryStep } from "./SummaryStep";
import type { SummaryInput } from "./types/summary";

@Workflow({ name: "summary", description: "Summarizes a text file.", steps: [SummaryStep] })
export class SummaryWorkflow extends WorkflowBase<SummaryInput, After<typeof SummaryStep>, string> {
  protected finish(state: After<typeof SummaryStep>): string {
    return state.summary;
  }
}
```

The program: it lists its components, starts the container and runs the workflow.

`examples/summary/summary-utils.ts`

```ts
import { HarnessApplication } from "@kerpetensh/harness-kit";
import { ReadFileTool } from "./ReadFileTool";
import { SummaryHarness } from "./SummaryHarness";
import { SummaryStep } from "./SummaryStep";
import { SummaryWorkflow } from "./SummaryWorkflow";
import { TextFile } from "./TextFile";
import type { SummaryInput } from "./types/summary";

export async function summarize(input: SummaryInput): Promise<string> {
  const app = await HarnessApplication.create({
    components: [TextFile, ReadFileTool, SummaryHarness, SummaryStep, SummaryWorkflow],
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
