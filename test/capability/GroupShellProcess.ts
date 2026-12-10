import { Capability, type ProcessSettings } from "../../src/index.ts";
import { ShellProcess } from "./ShellProcess.ts";

@Capability({ name: "group-shell", description: "Runs a shell script in a process group of its own in the tests." })
export class GroupShellProcess extends ShellProcess {
  protected override processSettings(): ProcessSettings {
    return { ...super.processSettings(), killGroup: true };
  }
}
