import { CommandCall } from "../cli/CommandCall.ts";
import type { Run } from "../run/Run.ts";
import { WorkflowEnd } from "../workflow/WorkflowEnd.ts";

/** Execution context passed to workflow step classes and inline `.step(name, fn)` handlers. */
export class StepContext {
  public readonly run: Run;
  private readonly stepName: string;

  public constructor(stepName: string, run: Run) {
    this.stepName = stepName;
    this.run = run;
  }

  /** The command a CLI is running this step's workflow as; read outside a command, it throws. */
  public get command(): CommandCall {
    return CommandCall.current(`the flow step ${this.stepName}`);
  }

  /** Ends the enclosing workflow early with `result`. */
  public end<Result>(result: Result): WorkflowEnd<Result> {
    return new WorkflowEnd(result);
  }
}
