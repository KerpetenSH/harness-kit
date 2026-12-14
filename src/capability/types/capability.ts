import type { Run } from "../../run/Run.ts";
import type { RunKey } from "../../run/RunKey.ts";
import type { RunClass } from "../../run/types/run.ts";

export interface CapabilityDeclaration {
  readonly name?: string;
  readonly description?: string;
  readonly permission?: string;
  /** `"run"` makes the capability a run component, built once per run; left out, it is a singleton of the program. */
  readonly scope?: "run";
}

export interface CapabilitySpec {
  readonly name: string;
  readonly description: string;
  readonly permission?: string;
  /** `"run"` makes the capability a run component, built once per run; left out, it is a singleton of the program. */
  readonly scope?: "run";
}

export type CapabilityClass<T extends object = object> = abstract new (...args: never[]) => T;

/** The parts every `defineCapability` definition has; the name is required, as there is no class to take it from. */
export interface CapabilityDefinitionParts {
  readonly name: string;
  readonly description?: string;
  readonly permission?: string;
}

/**
 * A capability `create` gives the instance of: once for the program when the container holds it, else once in each run
 * that needs it.
 */
export interface ProgramCapabilityDefinition<T extends object> extends CapabilityDefinitionParts {
  readonly scope?: undefined;
  readonly create: () => T;
}

/** A capability built once per run: `create` gets the run, to read its values with `run.get(key)`. */
export interface RunCapabilityDefinition<T extends object> extends CapabilityDefinitionParts {
  readonly scope: "run";
  readonly create: (run: Run) => T;
}

export type CapabilityDefinition<T extends object> = ProgramCapabilityDefinition<T> | RunCapabilityDefinition<T>;

export type UseTarget = RunClass | RunKey<unknown>;

/**
 * The options of `@Use`. A use is required unless `optional` is `true` (or `required` is `false`); an optional use
 * of a tool reads `undefined` when the run's permission group does not give it.
 */
export interface UseOptions {
  readonly optional?: boolean;
  readonly required?: boolean;
}

/** One `@Use` field: its name, the class it takes and whether it is required. */
export interface CapabilityUse {
  readonly field: string;
  readonly capability: RunClass;
  readonly required: boolean;
}

export type ProcessEnv = "inherit" | Readonly<Record<string, string>>;

export interface ProcessSettings {
  readonly command: string;
  readonly fixedArgs: readonly string[];
  readonly cwd: string;
  readonly env: ProcessEnv;
  /**
   * `true` starts the program in a process group of its own, and a kill reaches every program of that group: the
   * ones the program started too. Such a program gets no Ctrl+C from the terminal; give its runs a signal.
   */
  readonly killGroup?: boolean;
}

/** How one program is run: its time limit, what it reads from its standard input, and a signal that kills it. */
export interface ProcessRunOptions {
  readonly timeoutMs?: number;
  readonly input?: Uint8Array;
  /** When it aborts the program is killed; one that has aborted already starts nothing. */
  readonly signal?: AbortSignal;
}

export interface ProcessResult {
  readonly exitCode: number;
  readonly stdout: Buffer;
  readonly stderr: string;
}

/**
 * How a streamed program ended. A program that did not start gives the error text and, when the system named one,
 * the error code: `ENOENT` for a program that is not found.
 */
export type ProcessOutcome =
  | { readonly kind: "not_started"; readonly error: string; readonly code?: string }
  | { readonly kind: "timed_out"; readonly timeoutMs: number }
  | { readonly kind: "cancelled" }
  | { readonly kind: "stopped" }
  | { readonly kind: "exited"; readonly exitCode: number; readonly stderr: string };

export type PipedProcess = Bun.Subprocess<"ignore" | Uint8Array, "pipe", "pipe">;
