import { describe, expect, test } from "bun:test";
import { ShellProcess } from "./ShellProcess.ts";

describe("ProcessCapability.stream", () => {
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
});
