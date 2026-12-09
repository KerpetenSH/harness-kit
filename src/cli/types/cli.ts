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
  run(args: CommandArgs, io: Io): number | Promise<number>;
}

export type CliCommandEntry = CommandClass | PlainCliCommand;

export interface CreateCliOptions {
  readonly name: string;
  readonly version: string;
  readonly app: HarnessApplication;
  readonly commands: readonly CliCommandEntry[];
  readonly io?: Io;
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
