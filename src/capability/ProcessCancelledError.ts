/**
 * A program that `ProcessCapability.collect` started was killed because the signal it was given aborted, or it was
 * not started because the signal had aborted already. The message names the command, never the arguments.
 */
export class ProcessCancelledError extends Error {
  public readonly command: string;

  public constructor(command: string) {
    super(`${command} was cancelled and killed`);
    this.name = "ProcessCancelledError";
    this.command = command;
  }
}
