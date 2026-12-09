import { describe, expect, test } from "bun:test";
import type { Class } from "@asenajs/ioc";
import {
  type CliCommandEntry,
  createCli,
  ExitCode,
  HarnessApplication,
  PermissionGroupSet,
  Workflow,
} from "../../src/index.ts";
import { quietLogger } from "../harness-kit-utils.ts";
import { EchoCommand } from "./EchoCommand.ts";
import { EchoStep } from "./EchoStep.ts";
import { EchoTwinCommand } from "./EchoTwinCommand.ts";
import { PlainWorkflow } from "./PlainWorkflow.ts";
import { WaveCommand } from "./WaveCommand.ts";
import { WaveStep } from "./WaveStep.ts";

const COMPONENTS: readonly Class[] = [EchoCommand, EchoStep, WaveCommand, WaveStep];

async function started(
  components: readonly Class[],
  out: string[] = [],
  err: string[] = [],
): Promise<HarnessApplication> {
  const io = { out: (line: string) => out.push(line), err: (line: string) => err.push(line) };

  const app = await HarnessApplication.create({
    components,
    io,
    permissionGroups: new PermissionGroupSet({}),
    logger: quietLogger(),
  });

  await app.start();

  return app;
}

async function run(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const app = await started(COMPONENTS, out, err);

  try {
    const cli = await createCli({
      name: "demo",
      version: "9.8.7",
      app,
      commands: [EchoCommand, WaveCommand],
    });

    const code = await cli.run(argv);

    return { code, out, err };
  } finally {
    await app.stop();
  }
}

const USAGE = [
  "demo 9.8.7",
  "",
  "usage:",
  "  demo echo --text <text> [--loud | --quiet]",
  "      Print the text.",
  "  demo wave hello | bye",
  "      Wave hello or goodbye.",
  "  demo --version | --help",
  "",
  "echo volume: at most one of --loud, --quiet; --quiet when none is given",
].join("\n");

describe("createCli and Cli", () => {
  test("creates a CLI with name, version and commands", async () => {
    const app = await started(COMPONENTS);

    try {
      const cli = await createCli({
        name: "demo",
        version: "9.8.7",
        app,
        commands: [EchoCommand, WaveCommand],
      });

      expect(cli.name).toBe("demo");
      expect(cli.version).toBe("9.8.7");
    } finally {
      await app.stop();
    }
  });

  test("help and version come from the createCli options", async () => {
    expect(await run("--help")).toEqual({ code: ExitCode.OK, out: [USAGE], err: [] });
    expect(await run("-h")).toEqual({ code: ExitCode.OK, out: [USAGE], err: [] });
    expect(await run("help")).toEqual({ code: ExitCode.OK, out: [USAGE], err: [] });
    expect(await run()).toEqual({ code: ExitCode.USAGE, out: [USAGE], err: [] });
    expect(await run("-v")).toEqual({ code: ExitCode.OK, out: ["9.8.7"], err: [] });
    expect(await run("--version")).toEqual({ code: ExitCode.OK, out: ["9.8.7"], err: [] });
  });

  test("runs a command workflow with the input it makes of the command line and exits with its result", async () => {
    expect(await run("echo", "--text", "hi", "--loud")).toEqual({ code: ExitCode.OK, out: ["HI"], err: [] });

    expect(await run("echo", "--text", "fail")).toEqual({
      code: ExitCode.FAILED,
      out: [],
      err: ["demo echo: asked to fail"],
    });
  });

  test("a command with action words takes one of them first, and its flow steps read the command", async () => {
    expect(await run("wave", "bye")).toEqual({ code: ExitCode.OK, out: ["demo wave bye"], err: [] });

    expect(await run("wave")).toEqual({
      code: ExitCode.USAGE,
      out: [],
      err: ["demo wave: give one of hello, bye", USAGE],
    });

    expect(await run("wave", "hello", "--loud")).toEqual({
      code: ExitCode.USAGE,
      out: [],
      err: ["demo wave: Unknown option '--loud'", USAGE],
    });
  });

  test("supports plain non-workflow commands directly in createCli", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const app = await started(COMPONENTS, out, err);

    try {
      const ping: CliCommandEntry = {
        name: "ping",
        description: "Prints pong.",
        run: (_args, io) => {
          io.out("pong");

          return ExitCode.OK;
        },
      };

      const cli = await createCli({ name: "demo", version: "1.0.0", app, commands: [ping] });

      expect(await cli.run(["ping"])).toBe(ExitCode.OK);
      expect(out).toEqual(["pong"]);
      expect(err).toEqual([]);
    } finally {
      await app.stop();
    }
  });

  test("an unknown command or a bad argument is a usage error named after the program", async () => {
    expect(await run("nope")).toEqual({ code: ExitCode.USAGE, out: [], err: ['demo: unknown command "nope"', USAGE] });
    expect(await run("echo")).toEqual({ code: ExitCode.USAGE, out: [], err: ["demo echo: --text is required", USAGE] });

    expect((await run("echo", "--text", "a", "--loud", "--quiet")).err[0]).toBe(
      "demo echo: give at most one volume flag, not --loud and --quiet",
    );
  });

  test("an error a command throws while it runs is thrown on, without the usage", async () => {
    await expect(run("echo", "--text", "throw")).rejects.toThrow("asked to throw");

    const err: string[] = [];
    const app = await started(COMPONENTS, [], err);

    try {
      const crash: CliCommandEntry = {
        name: "crash",
        description: "Throws.",
        run: () => {
          throw new Error("disk full");
        },
      };

      const cli = await createCli({ name: "demo", version: "1.0.0", app, commands: [crash] });

      await expect(cli.run(["crash"])).rejects.toThrow("disk full");
      expect(await cli.run(["crash", "--loud"])).toBe(ExitCode.USAGE);
      expect(err[0]).toBe("demo crash: Unknown option '--loud'");
    } finally {
      await app.stop();
    }
  });

  test("a flow step that reads its command outside a command throws, naming the flow step", async () => {
    const app = await started(COMPONENTS);

    try {
      expect(await (await app.resolve(EchoCommand)).run({ text: "quiet" })).toBe(ExitCode.OK);

      await expect((await app.resolve(EchoCommand)).run({ text: "fail" })).rejects.toThrow(
        "the flow step echo read its command outside a command; a CLI runs a workflow with a command",
      );
    } finally {
      await app.stop();
    }
  });

  test("a command the CLI lists that is not registered in the container fails createCli", async () => {
    const app = await started([WaveCommand, WaveStep, EchoStep]);

    try {
      await expect(
        createCli({ name: "demo", version: "9.8.7", app, commands: [EchoCommand, WaveCommand] }),
      ).rejects.toThrow("the CLI demo lists EchoCommand, which is not registered in the container");
    } finally {
      await app.stop();
    }
  });

  test("a workflow listed by two CLIs fails createCli", async () => {
    const app = await started(COMPONENTS);

    try {
      await createCli({ name: "other", version: "1.0.0", app, commands: [EchoCommand] });

      await expect(createCli({ name: "demo", version: "9.8.7", app, commands: [EchoCommand] })).rejects.toThrow(
        "the workflow echo is listed by two CLIs, other and demo",
      );
    } finally {
      await app.stop();
    }
  });

  test("a workflow without a command listed by a CLI fails createCli", async () => {
    const app = await started([PlainWorkflow, EchoStep]);

    try {
      await expect(createCli({ name: "plain", version: "1.0.0", app, commands: [PlainWorkflow] })).rejects.toThrow(
        "the CLI plain lists the workflow plain, which has no command in its @Workflow spec",
      );
    } finally {
      await app.stop();
    }
  });

  test("two listed workflows with one command name fail createCli", async () => {
    const app = await started([EchoCommand, EchoTwinCommand, EchoStep]);

    try {
      await expect(
        createCli({ name: "twin", version: "1.0.0", app, commands: [EchoCommand, EchoTwinCommand] }),
      ).rejects.toThrow("the CLI twin lists two commands named echo");
    } finally {
      await app.stop();
    }
  });

  test("a flag of the oneOf group that has the name of an option is refused when the workflow is marked", () => {
    expect(() =>
      Workflow({
        name: "clash",
        description: "Has a flag named like an option.",
        steps: [],
        command: {
          name: "clash",
          usage: "",
          options: { loud: { type: "boolean" } },
          oneOf: { flags: ["loud", "quiet"], fallback: "quiet", label: "volume" },
        },
      }),
    ).toThrow("the clash flag --loud has the name of an option of the command");
  });

  test("a workflow that does not turn a command line into its input says so", () => {
    expect(() => new PlainWorkflow().commandInput({} as never)).toThrow(
      "the workflow plain does not turn a command line into its input; it overrides commandInput",
    );
  });
});
