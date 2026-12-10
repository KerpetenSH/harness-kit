import type { ReadableStreamDefaultReader } from "node:stream/web";
import { errorMessage } from "../harness-kit-utils.ts";
import { ProcessCancelledError } from "./ProcessCancelledError.ts";
import { ProcessTimeoutError } from "./ProcessTimeoutError.ts";
import type {
  PipedProcess,
  ProcessOutcome,
  ProcessResult,
  ProcessRunOptions,
  ProcessSettings,
} from "./types/capability.ts";

/**
 * A capability that runs a program. It reads the command, the fixed arguments, the working directory and the
 * environment from `processSettings` each time it starts the program, so a run capability can give them from the
 * values of its run.
 *
 * Every program it starts has a time limit, so none is left running behind the program that started it. `collect`
 * gives the program `MAX_RUN_MS` unless its caller gives a shorter `timeoutMs`; `stream` takes `timeoutMs` from its
 * caller. Both refuse a limit that is not a finite number over 0 or that is over `MAX_RUN_MS`: they throw a
 * `RangeError` and start nothing.
 *
 * The time runs until the program has exited and its output and error output are read to their end, not only until it
 * closes its output. When it is up, the program is killed, the reads that are still open are dropped, and the method
 * returns once the program is gone: `stream` reports `timed_out`, `collect` throws a `ProcessTimeoutError`. So it goes
 * for a program that closes its output and goes on running, and for one that has exited while a program it started
 * keeps the output or the error output open. `stream` kills the program too when `take` returns `false` or throws.
 *
 * A program gets no input unless its caller gives one: `input` is written to the program's standard input, which is
 * then closed. A program that ends without reading its input is no error. So a text of any length reaches a program
 * without being one of its arguments.
 *
 * The kill reaches the started program only. A program that one started in turn is not killed: the method stops
 * waiting for it and returns, and that program goes on until it ends by itself. With `killGroup: true` in the
 * settings the program gets a process group of its own, and the kill reaches every program of that group.
 *
 * A run takes a `signal` in its options. When it aborts, the program is killed as at the time limit: `stream`
 * reports `cancelled`, `collect` throws a `ProcessCancelledError`. A signal that has aborted already starts nothing.
 */
export abstract class ProcessCapability {
  /** The longest a program started by `collect` or `stream` may take to finish: 5 minutes. */
  public static readonly MAX_RUN_MS = 300_000;

  private static checkLimit(timeoutMs: number): void {
    if (Number.isFinite(timeoutMs) && timeoutMs > 0 && timeoutMs <= ProcessCapability.MAX_RUN_MS) return;

    throw new RangeError(
      `the time limit of a program is over 0 ms and at most ${ProcessCapability.MAX_RUN_MS} ms, not ${timeoutMs} ms`,
    );
  }

  protected abstract processSettings(): ProcessSettings;

  /**
   * Runs the program to its end and gives its exit code, its whole output and its error output. A program that does
   * not finish within `timeoutMs`, `MAX_RUN_MS` unless given, is killed, and `collect` throws a `ProcessTimeoutError`.
   * `input`, when given, is what the program reads from its standard input.
   */
  protected async collect(args: readonly string[], options?: ProcessRunOptions): Promise<ProcessResult>;

  protected async collect(args: readonly string[], timeoutMs?: number, input?: Uint8Array): Promise<ProcessResult>;

  protected async collect(
    args: readonly string[],
    given?: number | ProcessRunOptions,
    input?: Uint8Array,
  ): Promise<ProcessResult> {
    const { timeoutMs = ProcessCapability.MAX_RUN_MS, signal, ...rest } = this.runOptions(given, input);

    ProcessCapability.checkLimit(timeoutMs);

    const settings = this.processSettings();
    const chunks: Uint8Array[] = [];

    if (signal?.aborted === true) throw new ProcessCancelledError(settings.command);

    const outcome = await this.finish(
      this.spawn(settings, args, rest.input),
      (chunk) => {
        chunks.push(chunk);

        return true;
      },
      timeoutMs,
      settings.killGroup === true,
      signal,
    );

    if (outcome.kind === "exited") {
      return { exitCode: outcome.exitCode, stdout: Buffer.concat(chunks), stderr: outcome.stderr };
    }

    if (outcome.kind === "cancelled") throw new ProcessCancelledError(settings.command);

    throw new ProcessTimeoutError(settings.command, timeoutMs);
  }

  /**
   * Runs the program and gives `take` its output chunk by chunk; `take` returns `false` to stop it. The outcome says
   * how it went: the program exited, was stopped by `take`, was killed after `timeoutMs` or when the signal aborted,
   * or could not be started. `input`, when given, is what the program reads from its standard input.
   */
  protected async stream(
    args: readonly string[],
    take: (chunk: Uint8Array) => boolean,
    options: ProcessRunOptions,
  ): Promise<ProcessOutcome>;

  protected async stream(
    args: readonly string[],
    take: (chunk: Uint8Array) => boolean,
    timeoutMs: number,
    input?: Uint8Array,
  ): Promise<ProcessOutcome>;

  protected async stream(
    args: readonly string[],
    take: (chunk: Uint8Array) => boolean,
    given: number | ProcessRunOptions,
    input?: Uint8Array,
  ): Promise<ProcessOutcome> {
    const { timeoutMs = ProcessCapability.MAX_RUN_MS, signal, ...rest } = this.runOptions(given, input);

    ProcessCapability.checkLimit(timeoutMs);

    if (signal?.aborted === true) return { kind: "cancelled" };

    const settings = this.processSettings();
    let proc: PipedProcess;

    try {
      proc = this.spawn(settings, args, rest.input);
    } catch (error) {
      const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined;

      return { kind: "not_started", error: errorMessage(error), ...(code === undefined ? {} : { code }) };
    }

    return this.finish(proc, take, timeoutMs, settings.killGroup === true, signal);
  }

  private runOptions(given: number | ProcessRunOptions | undefined, input: Uint8Array | undefined): ProcessRunOptions {
    if (typeof given === "object") return given;

    return { ...(given === undefined ? {} : { timeoutMs: given }), ...(input === undefined ? {} : { input }) };
  }

  private async finish(
    proc: PipedProcess,
    take: (chunk: Uint8Array) => boolean,
    timeoutMs: number,
    group: boolean,
    signal: AbortSignal | undefined,
  ): Promise<ProcessOutcome> {
    const output = proc.stdout.getReader();
    const errors = proc.stderr.getReader();
    const stderr = this.text(errors);
    let timedOut = false;
    let cancelled = false;
    let stopped = false;

    const end = (): void => {
      this.kill(proc, group);
      output.cancel().catch(() => {});
      errors.cancel().catch(() => {});
    };

    const cancel = (): void => {
      cancelled = true;
      end();
    };

    const timer = setTimeout(() => {
      timedOut = true;
      end();
    }, timeoutMs);

    signal?.addEventListener("abort", cancel, { once: true });

    try {
      while (!stopped) {
        const { done, value } = await output.read();

        if (done) break;

        stopped = !take(value);
      }

      if (!stopped) {
        await proc.exited;
        await stderr;
      }
    } catch (error) {
      if (!timedOut && !cancelled) {
        end();
        await proc.exited;

        throw error;
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }

    if (timedOut || cancelled) {
      await proc.exited;

      return timedOut ? { kind: "timed_out", timeoutMs } : { kind: "cancelled" };
    }

    if (stopped) {
      end();
      await proc.exited;

      return { kind: "stopped" };
    }

    return { kind: "exited", exitCode: await proc.exited, stderr: await stderr };
  }

  private kill(proc: PipedProcess, group: boolean): void {
    if (!group) {
      proc.kill("SIGKILL");

      return;
    }

    try {
      process.kill(-proc.pid, "SIGKILL");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
    }
  }

  private async text(reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>): Promise<string> {
    const decoder = new TextDecoder();
    let text = "";
    let chunk = await reader.read();

    while (!chunk.done) {
      text += decoder.decode(chunk.value, { stream: true });
      chunk = await reader.read();
    }

    return text + decoder.decode();
  }

  private spawn(settings: ProcessSettings, args: readonly string[], input?: Uint8Array): PipedProcess {
    const { command, fixedArgs, cwd, env } = settings;

    return Bun.spawn([command, ...fixedArgs, ...args], {
      cwd,
      ...(settings.killGroup === true ? { detached: true } : {}),
      ...(env === "inherit" ? {} : { env: { ...env } }),
      stdin: input ?? "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
  }
}
