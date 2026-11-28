import type { ReadableStreamDefaultReader } from "node:stream/web";
import { errorMessage } from "../harness-kit-utils.ts";
import { CapabilityBase } from "./CapabilityBase.ts";
import { ProcessTimeoutError } from "./ProcessTimeoutError.ts";
import type { PipedProcess, ProcessOutcome, ProcessResult, ProcessSettings } from "./types/capability.ts";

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
 * waiting for it and returns, and that program goes on until it ends by itself.
 */
export abstract class ProcessCapability extends CapabilityBase {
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
  protected async collect(
    args: readonly string[],
    timeoutMs: number = ProcessCapability.MAX_RUN_MS,
    input?: Uint8Array,
  ): Promise<ProcessResult> {
    ProcessCapability.checkLimit(timeoutMs);

    const settings = this.processSettings();
    const chunks: Uint8Array[] = [];

    const outcome = await this.finish(
      this.spawn(settings, args, input),
      (chunk) => {
        chunks.push(chunk);

        return true;
      },
      timeoutMs,
    );

    if (outcome.kind === "exited") {
      return { exitCode: outcome.exitCode, stdout: Buffer.concat(chunks), stderr: outcome.stderr };
    }

    throw new ProcessTimeoutError(settings.command, timeoutMs);
  }

  /**
   * Runs the program and gives `take` its output chunk by chunk; `take` returns `false` to stop it. The outcome says
   * how it went: the program exited, was stopped by `take`, was killed after `timeoutMs`, or could not be started.
   * `input`, when given, is what the program reads from its standard input.
   */
  protected async stream(
    args: readonly string[],
    take: (chunk: Uint8Array) => boolean,
    timeoutMs: number,
    input?: Uint8Array,
  ): Promise<ProcessOutcome> {
    ProcessCapability.checkLimit(timeoutMs);

    let proc: PipedProcess;

    try {
      proc = this.spawn(this.processSettings(), args, input);
    } catch (error) {
      const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined;

      return { kind: "not_started", error: errorMessage(error), ...(code === undefined ? {} : { code }) };
    }

    return this.finish(proc, take, timeoutMs);
  }

  private async finish(
    proc: PipedProcess,
    take: (chunk: Uint8Array) => boolean,
    timeoutMs: number,
  ): Promise<ProcessOutcome> {
    const output = proc.stdout.getReader();
    const errors = proc.stderr.getReader();
    const stderr = this.text(errors);
    let timedOut = false;
    let stopped = false;

    const end = (): void => {
      proc.kill("SIGKILL");
      output.cancel().catch(() => {});
      errors.cancel().catch(() => {});
    };

    const timer = setTimeout(() => {
      timedOut = true;
      end();
    }, timeoutMs);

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
      if (!timedOut) {
        end();
        await proc.exited;

        throw error;
      }
    } finally {
      clearTimeout(timer);
    }

    if (timedOut) {
      await proc.exited;

      return { kind: "timed_out", timeoutMs };
    }

    if (stopped) {
      end();
      await proc.exited;

      return { kind: "stopped" };
    }

    return { kind: "exited", exitCode: await proc.exited, stderr: await stderr };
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
      ...(env === "inherit" ? {} : { env: { ...env } }),
      stdin: input ?? "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
  }
}
