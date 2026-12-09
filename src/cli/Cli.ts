import { errorMessage } from "../harness-kit-utils.ts";
import { CommandCall } from "./CommandCall.ts";
import { ExitCode } from "./ExitCode.ts";
import type { ExposedCommand, Io } from "./types/cli.ts";

/**
 * A command-line program built with `createCli`. Runs `--help`, `--version`, argument parsing, `CommandCall` scoping,
 * and command execution.
 */
export class Cli {
  public readonly name: string;
  public readonly version: string;
  private readonly io: Io;
  private readonly commands: ReadonlyMap<string, ExposedCommand>;

  public constructor(name: string, version: string, io: Io, commands: ReadonlyMap<string, ExposedCommand>) {
    this.name = name;
    this.version = version;
    this.io = io;
    this.commands = commands;
  }

  public get usage(): string {
    const { name, version } = this;
    const lines = [...this.commands.values()].map((command) => command.line);

    return [
      `${name} ${version}`,
      "",
      "usage:",
      ...lines.flatMap((line) => [`  ${line.usageLine()}`, `      ${line.description}`]),
      `  ${name} --version | --help`,
      "",
      ...lines.flatMap((line) => line.usageNotes()),
    ].join("\n");
  }

  public async run(argv: readonly string[]): Promise<number> {
    const { io } = this;
    const [name, ...rest] = argv;

    if (name === undefined || name === "--help" || name === "-h" || name === "help") {
      io.out(this.usage);

      return name === undefined ? ExitCode.USAGE : ExitCode.OK;
    }

    if (name === "--version" || name === "-v") {
      io.out(this.version);

      return ExitCode.OK;
    }

    const command = this.commands.get(name);

    if (command === undefined) {
      io.err(`${this.name}: unknown command ${JSON.stringify(name)}`);
      io.err(this.usage);

      return ExitCode.USAGE;
    }

    const { line, handler } = command;

    try {
      const args = line.parse(rest);

      return await CommandCall.enter(new CommandCall(this.name, line.name, io), () => handler.run(args));
    } catch (error) {
      io.err(`${this.name} ${line.name}: ${errorMessage(error)}`);
      io.err(this.usage);

      return ExitCode.USAGE;
    }
  }
}
