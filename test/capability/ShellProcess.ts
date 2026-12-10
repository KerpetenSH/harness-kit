import {
  Capability,
  ProcessCapability,
  type ProcessOutcome,
  type ProcessResult,
  type ProcessRunOptions,
  type ProcessSettings,
} from "../../src/index.ts";

@Capability({ name: "shell", description: "Runs a shell script in the tests." })
export class ShellProcess extends ProcessCapability {
  public run(
    script: string,
    timeoutMs: number,
    take: (chunk: Uint8Array) => boolean = () => true,
    input?: Uint8Array,
  ): Promise<ProcessOutcome> {
    return this.stream(["-c", script], take, timeoutMs, input);
  }

  public gather(script: string, timeoutMs?: number, input?: Uint8Array): Promise<ProcessResult> {
    return this.collect(["-c", script], timeoutMs, input);
  }

  public runWith(script: string, options: ProcessRunOptions): Promise<ProcessOutcome> {
    return this.stream(["-c", script], () => true, options);
  }

  public gatherWith(script: string, options: ProcessRunOptions): Promise<ProcessResult> {
    return this.collect(["-c", script], options);
  }

  protected processSettings(): ProcessSettings {
    return { command: "sh", fixedArgs: [], cwd: import.meta.dir, env: "inherit" };
  }
}
