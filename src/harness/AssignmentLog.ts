import type { HarnessLogFields, HarnessLogger } from "./types/harness.ts";

/** The log of a run with assignments: every line carries the log fields of the assignment that is open. */
export class AssignmentLog implements HarnessLogger {
  /** The log fields of the open assignment; `undefined` when it has none or no assignment is open. */
  public open: HarnessLogFields | undefined;
  private readonly log: HarnessLogger;

  public constructor(log: HarnessLogger, open: HarnessLogFields | undefined) {
    this.log = log;
    this.open = open;
  }

  public debug(message: string, fields?: HarnessLogFields): void {
    this.log.debug(message, this.with(fields));
  }

  public info(message: string, fields?: HarnessLogFields): void {
    this.log.info(message, this.with(fields));
  }

  public warn(message: string, fields?: HarnessLogFields): void {
    this.log.warn(message, this.with(fields));
  }

  private with(fields: HarnessLogFields | undefined): HarnessLogFields | undefined {
    return this.open === undefined ? fields : { ...this.open, ...fields };
  }
}
