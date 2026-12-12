import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProcessCancelledError, ProcessCapability, ProcessTimeoutError } from "../../src/index.ts";
import { GroupShellProcess } from "./GroupShellProcess.ts";
import { MissingProgram } from "./MissingProgram.ts";
import { ShellProcess } from "./ShellProcess.ts";

const folder = mkdtempSync(join(tmpdir(), "kit-process-"));

/** A script that writes its process id to `file` and then never ends; `before` runs between the two. */
function sleeper(file: string, before = ""): string {
  return `echo $$ > '${join(folder, file)}'; ${before} exec sleep 30`;
}

function running(file: string): boolean {
  const pid = Number(readFileSync(join(folder, file), "utf8").trim());

  expect(pid).toBeGreaterThan(0);

  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

/** A script that starts a program of its own, writes both process ids to `name`.child and `name`.parent, and waits. */
function family(name: string): string {
  return `sleep 30 & echo $! > '${join(folder, `${name}.child`)}'; echo $$ > '${join(folder, `${name}.parent`)}'; wait`;
}

/** Whether the program of `file` is gone, asked again for up to two seconds: a killed program takes a moment to go. */
async function gone(file: string): Promise<boolean> {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (!running(file)) return true;

    await Bun.sleep(50);
  }

  return false;
}

function abortSoon(ms = 150): AbortSignal {
  const controller = new AbortController();

  setTimeout(() => controller.abort(), ms);

  return controller.signal;
}

afterAll(() => {
  for (const name of ["alone"]) {
    if (running(`${name}.child`)) process.kill(Number(readFileSync(join(folder, `${name}.child`), "utf8").trim()));
  }

  rmSync(folder, { recursive: true, force: true });
});

describe("ProcessCapability.stream", () => {
  test("a program that is not found is not started, and the outcome carries the error code of the system", async () => {
    const outcome = await new MissingProgram().start();

    expect(outcome).toMatchObject({ kind: "not_started", code: "ENOENT" });
    expect(outcome.kind === "not_started" && outcome.error).not.toBe("");
  });

  test("gives the exit code and the error output of a program that ends in time", async () => {
    const outcome = await new ShellProcess().run("echo out; echo problem >&2; exit 3", 5_000);

    expect(outcome).toEqual({ kind: "exited", exitCode: 3, stderr: "problem\n" });
  });

  test("waits for a program that closes its output before it ends", async () => {
    const outcome = await new ShellProcess().run("exec 1>&- 2>&-; sleep 0.2; exit 4", 5_000);

    expect(outcome).toEqual({ kind: "exited", exitCode: 4, stderr: "" });
  });

  test("kills a program that closes its output and goes on running, and reports the timeout", async () => {
    const started = Date.now();
    const outcome = await new ShellProcess().run("exec 1>&- 2>&-; exec sleep 30", 300);

    expect(outcome).toEqual({ kind: "timed_out", timeoutMs: 300 });
    expect(Date.now() - started).toBeLessThan(5_000);
  }, 10_000);

  test("reports the timeout when the program has ended and a program it started keeps the error output open", async () => {
    const started = Date.now();
    const outcome = await new ShellProcess().run("sleep 2 >/dev/null & exit 0", 300);

    expect(outcome).toEqual({ kind: "timed_out", timeoutMs: 300 });
    expect(Date.now() - started).toBeLessThan(1_500);
  }, 10_000);

  test("reports the timeout when the program has ended and a program it started keeps the output open", async () => {
    const started = Date.now();
    const outcome = await new ShellProcess().run("sleep 2 2>/dev/null & exit 0", 300);

    expect(outcome).toEqual({ kind: "timed_out", timeoutMs: 300 });
    expect(Date.now() - started).toBeLessThan(1_500);
  }, 10_000);

  test("the program is gone when stream returns after the timeout or after take stopped it", async () => {
    const started = Date.now();

    expect(await new ShellProcess().run(sleeper("stream-timeout"), 300)).toEqual({ kind: "timed_out", timeoutMs: 300 });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(running("stream-timeout")).toBe(false);

    expect(await new ShellProcess().run(sleeper("stream-stopped", "echo out;"), 5_000, () => false)).toEqual({
      kind: "stopped",
    });

    expect(running("stream-stopped")).toBe(false);
  }, 10_000);

  test("takes a time limit up to the maximum and refuses one over it, not over 0 or not finite", async () => {
    expect(ProcessCapability.MAX_RUN_MS).toBe(300_000);

    expect(await new ShellProcess().run("exit 0", ProcessCapability.MAX_RUN_MS)).toEqual({
      kind: "exited",
      exitCode: 0,
      stderr: "",
    });

    for (const limit of [ProcessCapability.MAX_RUN_MS + 1, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const error = await new ShellProcess().run(sleeper("stream-refused"), limit).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(RangeError);

      expect((error as Error).message).toBe(
        `the time limit of a program is over 0 ms and at most 300000 ms, not ${limit} ms`,
      );
    }

    expect(() => readFileSync(join(folder, "stream-refused"))).toThrow();
  });
});

describe("ProcessCapability.collect", () => {
  test("gives the exit code, the whole output and the error output of a program that ends in time", async () => {
    expect(await new ShellProcess().gather("printf out; echo problem >&2; exit 3")).toEqual({
      exitCode: 3,
      stdout: Buffer.from("out"),
      stderr: "problem\n",
    });

    expect(await new ShellProcess().gather("exit 0", 5_000)).toEqual({
      exitCode: 0,
      stdout: Buffer.from(""),
      stderr: "",
    });
  });

  test("kills a program that never ends, throws an error that names the command and the limit, and the program is gone", async () => {
    const started = Date.now();
    const error = await new ShellProcess().gather(sleeper("collect-timeout"), 300).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProcessTimeoutError);

    expect(error).toMatchObject({
      name: "ProcessTimeoutError",
      command: "sh",
      timeoutMs: 300,
      message: "sh did not finish within 300 ms and was killed",
    });

    expect(Date.now() - started).toBeLessThan(2_000);
    expect(running("collect-timeout")).toBe(false);
  }, 5_000);

  test("gives up on a program that has ended while a program it started keeps a pipe open", async () => {
    for (const script of ["sleep 2 >/dev/null & exit 0", "sleep 2 2>/dev/null & exit 0"]) {
      const started = Date.now();
      const error = await new ShellProcess().gather(script, 300).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ProcessTimeoutError);
      expect(Date.now() - started).toBeLessThan(1_500);
    }
  }, 10_000);

  test("refuses a time limit over the maximum, not over 0 or not finite, and starts nothing", async () => {
    for (const limit of [ProcessCapability.MAX_RUN_MS + 1, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const error = await new ShellProcess()
        .gather(sleeper("collect-refused"), limit)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(RangeError);
    }

    expect(() => readFileSync(join(folder, "collect-refused"))).toThrow();
  });
});

describe("the input of a program", () => {
  test("collect gives the input to the program on its standard input and closes it", async () => {
    const result = await new ShellProcess().gather("cat; printf end", undefined, Buffer.from("line one\nşu satır\n"));

    expect(result).toEqual({ exitCode: 0, stdout: Buffer.from("line one\nşu satır\nend"), stderr: "" });
  });

  test("stream gives the input to the program too", async () => {
    const chunks: Uint8Array[] = [];

    const outcome = await new ShellProcess().run(
      "tr a-z A-Z",
      5_000,
      (chunk) => {
        chunks.push(chunk);

        return true;
      },
      Buffer.from("shout"),
    );

    expect(outcome).toEqual({ kind: "exited", exitCode: 0, stderr: "" });
    expect(Buffer.concat(chunks).toString("utf8")).toBe("SHOUT");
  });

  test("an input larger than a pipe holds goes through whole", async () => {
    const input = Buffer.alloc(3_000_000, "x");
    const result = await new ShellProcess().gather("cat", 20_000, input);

    expect(result.exitCode).toBe(0);
    expect(result.stdout.length).toBe(input.length);
    expect(result.stdout.equals(input)).toBe(true);
  }, 30_000);

  test("a program that ends without reading its input is no error", async () => {
    const result = await new ShellProcess().gather("printf done; exit 2", 20_000, Buffer.alloc(3_000_000, "x"));

    expect(result).toEqual({ exitCode: 2, stdout: Buffer.from("done"), stderr: "" });
  }, 30_000);

  test("without an input the program reads nothing", async () => {
    expect(await new ShellProcess().gather("cat; printf end")).toEqual({
      exitCode: 0,
      stdout: Buffer.from("end"),
      stderr: "",
    });
  });
});

describe("a signal given to a run", () => {
  test("kills the program when it aborts: stream reports cancelled and collect throws an error that names the command", async () => {
    const shell = new ShellProcess();
    const start = Date.now();

    expect(await shell.runWith(sleeper("streamed.pid"), { timeoutMs: 20_000, signal: abortSoon() })).toEqual({
      kind: "cancelled",
    });

    expect(Date.now() - start).toBeLessThan(5000);
    expect(running("streamed.pid")).toBe(false);

    const failure = await shell.gatherWith(sleeper("collected.pid"), { signal: abortSoon() }).catch((error) => error);

    expect(failure).toBeInstanceOf(ProcessCancelledError);
    expect(failure).toMatchObject({ message: "sh was cancelled and killed", command: "sh" });
    expect(running("collected.pid")).toBe(false);
  });

  test("starts nothing when it has aborted already", async () => {
    const shell = new ShellProcess();
    const aborted = AbortSignal.abort();
    const mark = join(folder, "never.txt");

    expect(await shell.runWith(`echo x > '${mark}'`, { signal: aborted })).toEqual({ kind: "cancelled" });

    await expect(shell.gatherWith(`echo x > '${mark}'`, { signal: aborted })).rejects.toBeInstanceOf(
      ProcessCancelledError,
    );

    expect(existsSync(mark)).toBe(false);
  });

  test("the options take the input and the time limit too, and a signal that never aborts changes nothing", async () => {
    const shell = new ShellProcess();
    const signal = new AbortController().signal;
    const input = new TextEncoder().encode("from options");

    expect((await shell.gatherWith("cat", { input, signal })).stdout.toString()).toBe("from options");

    expect(await shell.runWith(sleeper("limited.pid"), { timeoutMs: 100, signal })).toEqual({
      kind: "timed_out",
      timeoutMs: 100,
    });

    expect(running("limited.pid")).toBe(false);
  });
});

describe("a program in a process group of its own", () => {
  test("without killGroup a cancel kills the program and leaves the one it started running", async () => {
    expect(await new ShellProcess().runWith(family("alone"), { signal: abortSoon() })).toEqual({ kind: "cancelled" });
    expect(running("alone.parent")).toBe(false);
    expect(running("alone.child")).toBe(true);
  });

  test("with killGroup a cancel and the time limit kill the programs it started too", async () => {
    const shell = new GroupShellProcess();

    expect(await shell.runWith(family("group"), { signal: abortSoon() })).toEqual({ kind: "cancelled" });
    expect(await gone("group.parent")).toBe(true);
    expect(await gone("group.child")).toBe(true);

    expect(await shell.runWith(family("timed"), { timeoutMs: 150 })).toEqual({ kind: "timed_out", timeoutMs: 150 });
    expect(await gone("timed.parent")).toBe(true);
    expect(await gone("timed.child")).toBe(true);

    expect((await shell.gather("echo fine")).stdout.toString()).toBe("fine\n");
  });
});
