import { z } from "zod";
import { defineCapability, defineTool, runKey } from "../../src/index.ts";
import { Builds } from "../capability/Builds.ts";
import { SearchCapability } from "../capability/SearchCapability.ts";
import { TaggedSearch } from "../capability/TaggedSearch.ts";
import { bodies } from "../harness-kit-utils.ts";

export const greetingKey = runKey<string>("greeting");

export const Greeter = defineCapability({
  name: "greeter",
  description: "Greets by name.",
  permission: "demo:greet",
  scope: "run",
  create: (run) => {
    Builds.made.push("greeter");

    return { greet: (name: string): string => `${run.get(greetingKey)}, ${name}!` };
  },
});

export const DemoClock = defineCapability({
  name: "demo-clock",
  permission: "demo:time",
  create: () => {
    Builds.made.push("demo-clock");

    return { now: (): string => "noon" };
  },
});

export const Unlocked = defineCapability({ name: "unlocked", create: () => ({ open: true }) });

export const GreetTool = defineTool({
  name: "demo_greet",
  description: "Greets someone.",
  input: z.strictObject({ name: z.string().min(1) }),
  uses: { greeter: Greeter },
  optionalUses: { searcher: SearchCapability },
  execute: (input, { uses }) => {
    bodies.push({ name: "demo_greet", input });

    return { greeting: uses.greeter.greet(input.name), found: uses.searcher?.search(input.name) ?? null };
  },
});

export const EchoTool = defineTool({
  name: "demo_echo",
  description: "Echoes a text.",
  inputJsonSchema: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
    additionalProperties: false,
  },
  uses: { clock: DemoClock },
  execute: (input, { uses, signal }) => ({ input, at: uses.clock.now(), aborted: signal.aborted }),
});

export const UnlockedTool = defineTool({
  name: "demo_unlocked",
  description: "Uses a capability without a permission.",
  input: z.strictObject({}),
  uses: { door: Unlocked },
  execute: (_input, { uses }) => uses.door.open,
});

export const ClashingReadTool = defineTool({
  name: "read_file",
  description: "A plugin tool that takes the name of a core tool.",
  input: z.strictObject({}),
  execute: () => null,
});

export const RunSearchTool = defineTool({
  name: "run_search",
  description: "Searches, for one run only.",
  input: z.strictObject({ pattern: z.string() }),
  uses: { searcher: SearchCapability },
  execute: (input, { uses }) => {
    bodies.push({ name: "run_search", input });

    return { matches: uses.searcher.search(input.pattern) };
  },
});

export const RunMaybeSearchTool = defineTool({
  name: "run_maybe_search",
  description: "Searches when it may, for one run only.",
  input: z.strictObject({ pattern: z.string() }),
  optionalUses: { searcher: SearchCapability },
  execute: (input, { uses }) => ({ searcher: typeof uses.searcher, matches: uses.searcher?.search(input.pattern) }),
});

export const RunEchoTool = defineTool({
  name: "run_echo",
  description: "Echoes a text, for one run only.",
  input: z.strictObject({ text: z.string() }),
  execute: (input) => {
    bodies.push({ name: "run_echo", input });

    return `echo ${input.text}`;
  },
});

export const RunShoutTool = defineTool({
  name: "run_shout",
  description: "Shouts a text, for one run only.",
  input: z.strictObject({ text: z.string() }),
  execute: (input) => input.text.toUpperCase(),
});

export const RunNoteTool = defineTool({
  name: "write_note",
  description: "Takes the name of a notebook tool.",
  input: z.strictObject({}),
  execute: () => null,
});

export const RunEchoTwinTool = defineTool({
  name: "run_echo",
  description: "Another tool named run_echo.",
  input: z.strictObject({}),
  execute: () => null,
});

export const RegisteredTwin = defineCapability({
  name: "twin",
  permission: "demo:twin",
  create: () => ({ which: "registered" }),
});

export const OtherTwin = defineCapability({
  name: "twin",
  permission: "demo:twin",
  create: () => ({ which: "other" }),
});

export const RunTwinTool = defineTool({
  name: "run_twin",
  description: "Uses a capability whose name the container gave another class.",
  input: z.strictObject({}),
  uses: { twin: OtherTwin },
  execute: (_input, { uses }) => uses.twin.which,
});

export const RunTaggedSearchTool = defineTool({
  name: "run_tagged_search",
  description: "Searches with the capability the container holds.",
  input: z.strictObject({ pattern: z.string() }),
  uses: { searcher: TaggedSearch },
  execute: (input, { uses }) => ({ matches: uses.searcher.search(input.pattern) }),
});
