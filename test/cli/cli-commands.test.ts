import { describe, expect, test } from "bun:test";
import {
  type CliCommandEntry,
  type CreateCliOptions,
  createCli,
  ExitCode,
  HarnessApplication,
  type InteractiveCliCommand,
  type LineSession,
  PermissionGroupSet,
  type PlainCliCommand,
} from "../../src/index.ts";
import { quietLogger } from "../harness-kit-utils.ts";
import { EchoCommand } from "./EchoCommand.ts";
import { EchoStep } from "./EchoStep.ts";
import { ScriptedLines } from "./ScriptedLines.ts";

const SAY: PlainCliCommand = {
  name: "say",
  description: "Say the words.",
  usage: "[<words>] [<to>] [--loud]",
  options: { loud: { type: "boolean" } },
  positionals: ["words", "to"],
  run: (args, io) => {
    const words = args.positional("words") ?? "nothing";
    const to = args.positional("to");

    io.out(`${args.boolean("loud") ? words.toUpperCase() : words}${to === undefined ? "" : ` to ${to}`}`);

    return ExitCode.OK;
  },
};

async function run(
  argv: readonly string[],
  commands: readonly CliCommandEntry[],
  extra: Partial<Pick<CreateCliOptions, "defaultCommand" | "lines">> = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (line: string) => out.push(line), err: (line: string) => err.push(line) };

  const app = await HarnessApplication.create({
    components: [EchoCommand, EchoStep],
    io,
    permissionGroups: new PermissionGroupSet({}),
    logger: quietLogger(),
  });

  await app.start();

  try {
    const cli = await createCli({ name: "demo", version: "9.8.7", app, commands, ...extra });
    const code = await cli.run(argv);

    return { code, out, err, usage: cli.usage };
  } finally {
    await app.stop();
  }
}

function chat(lines: ScriptedLines, log: string[], extra: Partial<LineSession> = {}): InteractiveCliCommand {
  return {
    name: "chat",
    description: "Talk to the program.",
    usage: "[--mode <mode>]",
    options: { mode: { type: "string" } },
    start: (args, io) => {
      let mode = args.string("mode") ?? "calm";

      return {
        prompt: () => `${mode} > `,
        commands: {
          mode: {
            description: "sets the mode",
            run: (argument) => {
              if (argument === "") throw new Error("give a mode");

              mode = argument;
            },
          },
        },
        answer: async (line, signal) => {
          if (line === "boom") throw new Error("the answer broke");

          if (line === "wait") {
            queueMicrotask(() => lines.interrupt());

            await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));

            io.out("interrupted");

            return;
          }

          io.out(`${mode}: ${line} (${lines.listening} listening)`);
        },
        close: () => {
          log.push("closed");
        },
        ...extra,
      };
    },
  };
}

describe("positional arguments", () => {
  test("a command reads the arguments it names by their names", async () => {
    expect((await run(["say", "hello there", "you", "--loud"], [SAY])).out).toEqual(["HELLO THERE to you"]);
    expect((await run(["say", "--loud", "hi"], [SAY])).out).toEqual(["HI"]);
    expect((await run(["say"], [SAY])).out).toEqual(["nothing"]);
  });

  test("more arguments than names, and any argument of a command that names none, are usage errors", async () => {
    const many = await run(["say", "a", "b", "c"], [SAY]);

    expect(many.code).toBe(ExitCode.USAGE);

    expect(many.err[0]).toBe(
      "demo say: takes at most <words> <to>, not 3 arguments; put an argument with spaces in quotes",
    );

    const none = await run(["echo", "--text", "x", "stray"], [EchoCommand]);

    expect(none.code).toBe(ExitCode.USAGE);
    expect(none.err[0]).toContain("demo echo:");
    expect(none.out).toEqual([]);
  });

  test("a name the command does not declare throws when it is read", async () => {
    const wrong: PlainCliCommand = { ...SAY, run: (args) => (args.positional("other") === undefined ? 0 : 1) };

    await expect(run(["say"], [wrong])).rejects.toThrow("the say command declares no positional argument other");
  });
});

describe("the default command", () => {
  test("a line without a command runs it, with the flags of the line", async () => {
    expect((await run([], [EchoCommand, SAY], { defaultCommand: "say" })).out).toEqual(["nothing"]);
    expect((await run(["--loud"], [EchoCommand, SAY], { defaultCommand: "say" })).out).toEqual(["NOTHING"]);

    const named = await run(["echo", "--text", "x"], [EchoCommand, SAY], { defaultCommand: "say" });

    expect(named.out).toEqual(["x"]);
  });

  test("the CLI's own flags and an unknown command are not taken for it", async () => {
    const help = await run(["--help"], [SAY], { defaultCommand: "say" });

    expect(help.code).toBe(ExitCode.OK);
    expect(help.out[0]).toBe(help.usage);
    expect(help.usage).toContain("without a command: say");
    expect((await run(["--version"], [SAY], { defaultCommand: "say" })).out).toEqual(["9.8.7"]);

    const unknown = await run(["sing"], [SAY], { defaultCommand: "say" });

    expect(unknown.code).toBe(ExitCode.USAGE);
    expect(unknown.err[0]).toBe('demo: unknown command "sing"');
  });

  test("without one an empty line prints the usage, and one the CLI does not list is refused", async () => {
    const empty = await run([], [SAY]);

    expect(empty.code).toBe(ExitCode.USAGE);
    expect([...empty.out, ...empty.err]).toEqual([empty.usage]);
    expect(empty.usage).not.toContain("without a command");

    await expect(run([], [SAY], { defaultCommand: "sing" })).rejects.toThrow(
      "the CLI demo has the default command sing, which it does not list",
    );
  });
});

describe("an interactive command", () => {
  test("every line is answered until the input ends, and the session is closed", async () => {
    const lines = new ScriptedLines(["hello", "", "  again  "]);
    const log: string[] = [];
    const ran = await run(["chat", "--mode", "kind"], [chat(lines, log)], { lines: () => lines });

    expect(ran.code).toBe(ExitCode.OK);
    expect(ran.out).toEqual(["kind: hello (1 listening)", "kind: again (1 listening)"]);
    expect(lines.prompts).toEqual(["kind > ", "kind > ", "kind > ", "kind > "]);
    expect(lines.listening).toBe(0);
    expect(lines.closed).toBe(1);
    expect(log).toEqual(["closed"]);
  });

  test("a slash command runs, /help lists them, an unknown one is named and /exit ends the loop", async () => {
    const lines = new ScriptedLines([
      "/mode loud",
      "hi",
      "/mode very  loud\tnow",
      "hi",
      "/nope",
      "/help",
      "/exit",
      "never read",
    ]);

    const log: string[] = [];
    const ran = await run(["chat"], [chat(lines, log)], { lines: () => lines });

    expect(ran.out).toEqual([
      "loud: hi (1 listening)",
      "very  loud\tnow: hi (1 listening)",
      "unknown command /nope; /help lists the commands",
      ["/mode  sets the mode", "/help  lists these commands", "/exit  ends the session"].join("\n"),
    ]);

    expect(lines.prompts).toEqual([
      "calm > ",
      "loud > ",
      "loud > ",
      "very  loud\tnow > ",
      "very  loud\tnow > ",
      "very  loud\tnow > ",
      "very  loud\tnow > ",
    ]);

    expect(log).toEqual(["closed"]);
  });

  test("an interrupt aborts the answer under way, and an error is reported without ending the loop", async () => {
    const lines = new ScriptedLines(["wait", "boom", "/mode", "still here"]);
    const log: string[] = [];
    const ran = await run(["chat"], [chat(lines, log)], { lines: () => lines, defaultCommand: "chat" });

    expect(ran.code).toBe(ExitCode.OK);
    expect(ran.out).toEqual(["interrupted", "calm: still here (1 listening)"]);
    expect(ran.err).toEqual(["demo chat: the answer broke", "demo chat: give a mode"]);
  });

  test("a session with a slash command of the loop's own is refused, and the lines are closed", async () => {
    const lines = new ScriptedLines(["hello"]);
    const clash = chat(lines, [], { commands: { exit: { description: "mine", run: () => {} } } });

    await expect(run(["chat"], [clash], { lines: () => lines })).rejects.toThrow(
      "the chat command has a slash command /exit, which every interactive command has",
    );

    expect(lines.closed).toBe(1);
    expect(lines.prompts).toEqual([]);
  });
});
