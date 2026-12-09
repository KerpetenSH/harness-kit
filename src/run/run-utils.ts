import { RunKey } from "./RunKey.ts";

/** Creates a typed `RunKey<T>` token for passing and reading run-scoped values via `@Use` and `Run.get`. */
export function runKey<T>(key: string): RunKey<T> {
  return new RunKey<T>(key);
}
