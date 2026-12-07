import type { AnyRunnableFlow, FlowNode } from "./types/flow.ts";

/** Represents a completed workflow with an explicit `finish` mapper. */
export class FinishedFlow<Input extends object, State extends object, Result> implements AnyRunnableFlow {
  public readonly _complete = true as const;
  public readonly _input!: () => Input;
  public readonly _state!: () => State;
  public readonly _result!: (result: Result) => Result;
  public readonly nodes: readonly FlowNode[];
  public readonly finishFn: (state: object) => unknown;

  public constructor(nodes: readonly FlowNode[], finishFn: (state: object) => unknown) {
    this.nodes = nodes;
    this.finishFn = finishFn;
  }
}
