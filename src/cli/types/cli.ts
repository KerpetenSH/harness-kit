import type { HarnessApplication } from "../../container/HarnessApplication.ts";
import type { WorkflowBase } from "../../workflow/WorkflowBase.ts";
import type { CommandArgs } from "../CommandArgs.ts";
import type { CommandLine } from "../CommandLine.ts";

export interface Io {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

export type CommandOptions = Readonly<Record<string, { readonly type: "string" | "boolean" }>>;

export type ParsedValues = Readonly<Record<string, string | boolean | undefined>>;

/**
 * A group of boolean flags of which a command line gives at most one. `fallback` is the choice when it gives none;
 * `label` names the group in the usage notes and in the error for two flags.
 */
export interface OneOfSpec {
  readonly flags: readonly string[];
  readonly fallback: string;
  readonly label: string;
}

/**
 * What makes a workflow a command, the part of `@Workflow` a CLI reads.
 */
export interface CommandSpec {
  readonly name: string;
  readonly usage: string;
  readonly options: CommandOptions;
  readonly oneOf?: OneOfSpec;
  readonly actions?: readonly string[];
  /**
   * The names of the arguments the line takes without a flag, in their order; `args.positional(name)` reads one.
   * Each may be missing on the line. More of them than names is a usage error.
   */
  readonly positionals?: readonly string[];
}

/** A workflow class a CLI lists: one whose result is the exit code of the command. */
export type CommandClass = abstract new () => WorkflowBase<object, object, number>;

/** A standalone command entry passed directly to `createCli` without a workflow class. */
export interface PlainCliCommand {
  readonly name: string;
  readonly description: string;
  readonly usage?: string;
  readonly options?: CommandOptions;
  readonly oneOf?: OneOfSpec;
  readonly actions?: readonly string[];
  readonly positionals?: readonly string[];
  run(args: CommandArgs, io: Io): number | Promise<number>;
}

/**
 * An interactive command passed directly to `createCli`: it reads lines until the input ends, as a chat does.
 * `start` gives the `LineSession` that answers them; the CLI runs the loop and exits with 0 when it ends.
 */
export interface InteractiveCliCommand {
  readonly name: string;
  readonly description: string;
  readonly usage?: string;
  readonly options?: CommandOptions;
  readonly oneOf?: OneOfSpec;
  readonly actions?: readonly string[];
  readonly positionals?: readonly string[];
  start(args: CommandArgs, io: Io): LineSession | Promise<LineSession>;
}

/** What answers the lines of an interactive command while it runs. */
export interface LineSession {
  /** The slash commands of the session by their names without the slash; `/help` and `/exit` are always there. */
  readonly commands?: Readonly<Record<string, SlashCommand>>;
  /** The prompt shown before the next line. */
  prompt(): string;
  /** Answers one line that is no slash command. `signal` aborts when the person interrupts the answer. */
  answer(line: string, signal: AbortSignal): void | Promise<void>;
  /** Runs once when the loop ends, whichever way it ends. */
  close?(): void | Promise<void>;
}

/** One slash command of an interactive command; `argument` is the rest of the line after its name. */
export interface SlashCommand {
  readonly description: string;
  run(argument: string): void | Promise<void>;
}

/**
 * Where an interactive command reads its lines. `ask` gives the next line, or `undefined` when the input ended.
 * `onInterrupt` registers a listener for the person's Ctrl+C and gives the function that removes it.
 */
export interface LineSource {
  ask(prompt: string): Promise<string | undefined>;
  onInterrupt(listener: () => void): () => void;
  close(): void;
}

export type CliCommandEntry = CommandClass | PlainCliCommand | InteractiveCliCommand;

export interface CreateCliOptions {
  readonly name: string;
  readonly version: string;
  readonly app: HarnessApplication;
  readonly commands: readonly CliCommandEntry[];
  readonly io?: Io;
  /**
   * The command that runs when the line names none: an empty line, or one that starts with a flag other than the
   * CLI's own `--help` and `--version`. Left out, an empty line prints the usage.
   */
  readonly defaultCommand?: string;
  /** Opens the lines an interactive command reads; left out, the terminal's (`TerminalLines`). */
  readonly lines?: () => LineSource;
}

export interface CliCommandHandler {
  /** Reads the parsed command line and gives the call that runs the command. A line it cannot take throws here. */
  bind(args: CommandArgs): () => number | Promise<number>;
}

/** A command of a started CLI: its command line and runner. */
export interface ExposedCommand {
  readonly line: CommandLine;
  readonly handler: CliCommandHandler;
}
