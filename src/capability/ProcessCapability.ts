import type { ReadableStreamDefaultReader } from "node:stream/web";
import { errorMessage } from "../harness-kit-utils.ts";
import { CapabilityBase } from "./CapabilityBase.ts";
import type { PipedProcess, ProcessOutcome, ProcessResult, ProcessSettings } from "./types/capability.ts";

/**
 * A capability that runs a program. It reads the command, the fixed arguments, the working directory and the
 * environment from `processSettings` each time it starts the program, so a run capability can give them from the
 * values of its run.
 *
 * `stream` gives the program `timeoutMs` to end: the time runs until the program has exited and its output and error
 * output are read to their end, not only until it closes its output. A program that closes its output and goes on
 * running is killed and reported as `timed_out`. So is one that has exited while a program it started keeps the output
 * or the error output open: `stream` stops reading then and returns; it does not kill that other program.
 */
export abstract class ProcessCapability extends CapabilityBase {
  protected abstract processSettings(): ProcessSettings;

  protected async collect(args: readonly string[]): Promise<ProcessResult> {
    const proc = this.spawn(args);

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).arrayBuffer(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    return { exitCode, stdout: Buffer.from(stdout), stderr };
  }

  protected async stream(
    args: readonly string[],
    take: (chunk: Uint8Array) => boolean,
    timeoutMs: number,
  ): Promise<ProcessOutcome> {
    let proc: PipedProcess;

    try {
      proc = this.spawn(args);
    } catch (error) {
      return { kind: "not_started", error: errorMessage(error) };
    }

    const output = proc.stdout.getReader();
    const errors = proc.stderr.getReader();
    const stderr = this.text(errors);
    let timedOut = false;
    let stopped = false;

    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill("SIGKILL");
      output.cancel().catch(() => {});
      errors.cancel().catch(() => {});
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
      if (!timedOut) throw error;
    } finally {
      clearTimeout(timer);
    }

    if (timedOut) return { kind: "timed_out", timeoutMs };

    if (stopped) {
      proc.kill("SIGKILL");
      await output.cancel().catch(() => {});
      await errors.cancel().catch(() => {});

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

  private spawn(args: readonly string[]): PipedProcess {
    const { command, fixedArgs, cwd, env } = this.processSettings();

    return Bun.spawn([command, ...fixedArgs, ...args], {
      cwd,
      ...(env === "inherit" ? {} : { env: { ...env } }),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
  }
}
