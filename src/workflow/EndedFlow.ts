import type { AnyRunnableFlow, EndedBranch, FlowNode } from "./types/flow.ts";

/** Represents a workflow whose paths have all ended early; no further steps or `finish()` may follow. */
export class EndedFlow<Input extends object, Result, EndResults = Result>
  implements EndedBranch<Result, EndResults>, AnyRunnableFlow
{
  public readonly _complete = true as const;
  public readonly _branchKind = "ended" as const;
  public readonly _input!: () => Input;
  public readonly _state!: () => Input;
  public readonly _result!: (result: Result) => Result;
  public readonly _endResults!: () => EndResults;
  public readonly nodes: readonly FlowNode[];
  public readonly fragmentName: string | undefined;

  public constructor(nodes: readonly FlowNode[], fragmentName?: string) {
    this.nodes = nodes;
    this.fragmentName = fragmentName;
  }
}
