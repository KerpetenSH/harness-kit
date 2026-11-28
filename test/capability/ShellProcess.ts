import { Capability, ProcessCapability, type ProcessOutcome, type ProcessSettings } from "../../src/index.ts";

@Capability({ name: "shell", description: "Runs a shell script in the tests." })
export class ShellProcess extends ProcessCapability {
  public run(script: string, timeoutMs: number): Promise<ProcessOutcome> {
    return this.stream(["-c", script], () => true, timeoutMs);
  }

  protected processSettings(): ProcessSettings {
    return { command: "sh", fixedArgs: [], cwd: import.meta.dir, env: "inherit" };
  }
}
