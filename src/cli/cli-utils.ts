import { registeredName } from "../container/container-utils.ts";
import { KitNames } from "../container/KitNames.ts";
import type { WorkflowBase } from "../workflow/WorkflowBase.ts";
import { Cli } from "./Cli.ts";
import { CommandLine } from "./CommandLine.ts";
import type { CommandSpec, CreateCliOptions, ExposedCommand, Io } from "./types/cli.ts";

/** The names as command line flags: `--name`. */
export function flagNames(names: readonly string[]): readonly string[] {
  return names.map((name) => `--${name}`);
}

/** Builds a `Cli` from an ordered list of `@Workflow` command classes and/or plain CLI commands. */
export async function createCli(options: CreateCliOptions): Promise<Cli> {
  const io = options.io ?? (await options.app.resolve<Io>(KitNames.IO));
  const commands = new Map<string, ExposedCommand>();
  const missing: string[] = [];

  for (const entry of options.commands) {
    if (typeof entry !== "function") {
      if (commands.has(entry.name)) {
        throw new Error(`the CLI ${options.name} lists two commands named ${entry.name}`);
      }

      const spec: CommandSpec = {
        name: entry.name,
        usage: entry.usage ?? "",
        options: entry.options ?? {},
        ...(entry.oneOf === undefined ? {} : { oneOf: entry.oneOf }),
        ...(entry.actions === undefined ? {} : { actions: entry.actions }),
      };

      commands.set(entry.name, {
        line: new CommandLine(options.name, spec, entry.description),
        handler: {
          bind: (args) => () => entry.run(args, io),
        },
      });

      continue;
    }

    const name = registeredName(options.app.container, entry);

    if (name === undefined) {
      missing.push(entry.name);
      continue;
    }

    const workflow = (await options.app.container.resolve(name)) as WorkflowBase<object, object, number>;
    const command = workflow.expose(options.name);

    if (commands.has(command.name)) {
      throw new Error(`the CLI ${options.name} lists two commands named ${command.name}`);
    }

    commands.set(command.name, {
      line: new CommandLine(options.name, command, workflow.spec.description),
      handler: {
        bind: (args) => {
          const input = workflow.commandInput(args);

          return () => workflow.run(input);
        },
      },
    });
  }

  if (missing.length > 0) {
    throw new Error(`the CLI ${options.name} lists ${missing.join(", ")}, which is not registered in the container`);
  }

  return new Cli(options.name, options.version, io, commands);
}
