import { errorMessage } from "../harness-kit-utils.ts";
import type { CommandCall } from "./CommandCall.ts";
import { ExitCode } from "./ExitCode.ts";
import type { Io, LineSession, LineSource, SlashCommand } from "./types/cli.ts";

/**
 * Runs an interactive command: answers line after line until the input ends or `/exit`. An interrupt aborts the
 * answer under way; an answer or slash command that throws is reported on stderr and the loop goes on.
 */
export class LineLoop {
  public static readonly HELP = "help";

  public static readonly EXIT = "exit";

  private readonly session: LineSession;
  private readonly lines: LineSource;
  private readonly io: Io;
  private readonly call: CommandCall;

  public constructor(session: LineSession, lines: LineSource, io: Io, call: CommandCall) {
    for (const name of [LineLoop.HELP, LineLoop.EXIT]) {
      if (Object.hasOwn(session.commands ?? {}, name)) {
        throw new Error(`the ${call.name} command has a slash command /${name}, which every interactive command has`);
      }
    }

    this.session = session;
    this.lines = lines;
    this.io = io;
    this.call = call;
  }

  public async run(): Promise<number> {
    try {
      for (;;) {
        const line = (await this.lines.ask(this.session.prompt()))?.trim();

        if (line === undefined) break;

        if (line === "") continue;

        if (!line.startsWith("/")) {
          await this.answer(line);
          continue;
        }

        if (!(await this.slash(line.slice(1)))) break;
      }
    } finally {
      await this.session.close?.();
    }

    return ExitCode.OK;
  }

  private async answer(line: string): Promise<void> {
    const controller = new AbortController();
    const off = this.lines.onInterrupt(() => controller.abort());

    try {
      await this.session.answer(line, controller.signal);
    } catch (error) {
      this.call.report(errorMessage(error));
    } finally {
      off();
    }
  }

  private async slash(text: string): Promise<boolean> {
    const [, name = "", argument = ""] = /^(\S*)\s*([\s\S]*)$/.exec(text) ?? [];
    const commands = this.session.commands ?? {};

    if (name === LineLoop.EXIT) return false;

    if (name === LineLoop.HELP) {
      this.io.out(this.help(commands));

      return true;
    }

    const command = Object.hasOwn(commands, name) ? commands[name] : undefined;

    if (command === undefined) {
      this.io.out(`unknown command /${name}; /${LineLoop.HELP} lists the commands`);

      return true;
    }

    try {
      await command.run(argument);
    } catch (error) {
      this.call.report(errorMessage(error));
    }

    return true;
  }

  private help(commands: Readonly<Record<string, SlashCommand>>): string {
    const rows: (readonly [string, string])[] = [
      ...Object.entries(commands).map(([name, command]) => [name, command.description] as const),
      [LineLoop.HELP, "lists these commands"],
      [LineLoop.EXIT, "ends the session"],
    ];

    const width = Math.max(...rows.map(([name]) => name.length));

    return rows.map(([name, description]) => `/${name.padEnd(width)}  ${description}`).join("\n");
  }
}
