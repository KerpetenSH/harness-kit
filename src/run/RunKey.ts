/** A compile-time typed key for a value carried on a `Run` and read via `@Use(key)` or `run.get(key)`. */
export class RunKey<T> {
  public readonly key: string;
  declare public readonly _valueType: T;

  public constructor(key: string) {
    if (key.trim() === "") throw new Error("a run key must not be empty");

    this.key = key;
  }
}
