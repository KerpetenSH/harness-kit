/**
 * A program that `ProcessCapability.collect` started did not finish within its time limit and was killed. The message
 * names the command and the limit, never the arguments, which may hold outside data.
 */
export class ProcessTimeoutError extends Error {
  public readonly command: string;
  public readonly timeoutMs: number;

  public constructor(command: string, timeoutMs: number) {
    super(`${command} did not finish within ${timeoutMs} ms and was killed`);
    this.name = "ProcessTimeoutError";
    this.command = command;
    this.timeoutMs = timeoutMs;
  }
}
