import { kebabName } from "../harness-kit-utils.ts";
import type { Run } from "../run/Run.ts";
import { StepContext } from "./StepContext.ts";
import type {
  ChooseNode,
  DeriveNode,
  EndNode,
  ExecutionScope,
  FlowEnding,
  FlowNode,
  ForEachItemOutcome,
  ForEachNode,
  FragmentNode,
  IfElseNode,
  LoopNode,
  LoopOutcome,
  ParallelBranchOutcome,
  ParallelNode,
  RetryNode,
  StepNode,
  TryNode,
  WhenNode,
} from "./types/flow.ts";
import type { PartClass, PartRegistry, RunningPart } from "./types/workflow.ts";
import { WorkflowEnd } from "./WorkflowEnd.ts";
import { notPlainObject } from "./workflow-utils.ts";

/**
 * Executes a workflow's `FlowNode[]` AST inside an active `Run`, preparing `@Use` capabilities for each part,
 * enforcing plain-object outputs, and propagating `WorkflowEnd` and run-component failures.
 */
export class FlowRunner {
  private readonly workflowName: string;
  private readonly registry: PartRegistry;
  private readonly run: Run;
  private readonly rootScope: ExecutionScope;

  public constructor(workflowName: string, registry: PartRegistry, run: Run, initialState: object) {
    this.workflowName = workflowName;
    this.registry = registry;
    this.run = run;
    this.rootScope = { workflowName, state: initialState, added: {} };
  }

  /** The accumulated top-level state so `WorkflowBase.rescue` receives fields added before a failure. */
  public get state(): object {
    return this.rootScope.state;
  }

  /** Runs `nodes` to completion or early `WorkflowEnd`, calling `finish` if no path ended early. */
  public async execute<Result>(
    nodes: readonly FlowNode[],
    finish: (state: object) => Result | Promise<Result>,
  ): Promise<Result> {
    const ending = await this.walk(nodes, this.rootScope);

    if (ending !== undefined) return ending.result as Result;

    return finish(this.rootScope.state);
  }

  private partInstance(part: PartClass): RunningPart {
    const instance = this.registry.get(part);

    if (instance === undefined) {
      throw new Error(`the workflow ${this.workflowName} has no bound instance for ${part.name}`);
    }

    return instance;
  }

  private async walk(nodes: readonly FlowNode[], scope: ExecutionScope): Promise<FlowEnding | undefined> {
    for (const node of nodes) {
      const ending = await this.visit(node, scope);

      if (ending !== undefined) return ending;
    }

    return undefined;
  }

  private visit(node: FlowNode, scope: ExecutionScope): Promise<FlowEnding | undefined> {
    switch (node.kind) {
      case "step":
        return this.runStep(node, scope);
      case "derive":
        return this.runDerive(node, scope);
      case "when":
        return this.runWhen(node, scope);
      case "if-else":
        return this.runIfElse(node, scope);
      case "choose":
        return this.runChoose(node, scope);
      case "end":
        return this.runEnd(node, scope);
      case "parallel":
        return this.runParallel(node, scope);
      case "loop":
        return this.runLoop(node, scope);
      case "for-each":
        return this.runForEach(node, scope);
      case "try":
        return this.runTry(node, scope);
      case "retry":
        return this.runRetry(node, scope);
      case "fragment":
        return this.runFragment(node, scope);
    }
  }

  private mergeOutput(scope: ExecutionScope, label: string, output: unknown, asKey?: string): void {
    if (asKey !== undefined) {
      scope.state = { ...scope.state, [asKey]: output };
      scope.added = { ...scope.added, [asKey]: output };

      return;
    }

    const returned = typeof output === "object" && output !== null ? notPlainObject(output) : undefined;

    if (returned !== undefined) {
      throw new Error(
        `the flow step ${label} of the workflow ${scope.workflowName} returned ${returned}, not a plain object; the state is a plain record and keeps no getter or method of a class, so return a plain object`,
      );
    }

    if (typeof output !== "object" || output === null) {
      throw new Error(
        `the flow step ${label} of the workflow ${scope.workflowName} returned no object; the state is a plain record and keeps no getter or method of a class, so return a plain object`,
      );
    }

    const fields = output as Record<string, unknown>;

    scope.state = { ...scope.state, ...fields };
    scope.added = { ...scope.added, ...fields };
  }

  private async runPart(part: RunningPart, label: string, input: unknown): Promise<unknown> {
    await this.run.prepare(part);

    let output: unknown;
    const context = new StepContext(label, this.run);

    try {
      output = await part.execute(input as object, context);
    } catch (error) {
      this.run.throwFailure();

      throw error;
    }

    this.run.throwFailure();

    return output;
  }

  private async runStep(node: StepNode, scope: ExecutionScope): Promise<FlowEnding | undefined> {
    const part = this.partInstance(node.part);
    const label = part.name ?? kebabName(node.part.name, "Step");
    const input = node.inputMap === undefined ? scope.state : node.inputMap(scope.state);
    const output = await this.runPart(part, label, input);

    if (output instanceof WorkflowEnd) return { result: output.result };

    this.mergeOutput(scope, label, output, node.asKey);

    return undefined;
  }

  private async runDerive(node: DeriveNode, scope: ExecutionScope): Promise<FlowEnding | undefined> {
    const output = await node.fn(scope.state, new StepContext(node.name, this.run));

    if (output instanceof WorkflowEnd) return { result: output.result };

    this.mergeOutput(scope, node.name, output);

    return undefined;
  }

  private async runWhen(node: WhenNode, scope: ExecutionScope): Promise<FlowEnding | undefined> {
    if (!node.predicate(scope.state)) return undefined;

    return this.walk(node.steps, scope);
  }

  private async runIfElse(node: IfElseNode, scope: ExecutionScope): Promise<FlowEnding | undefined> {
    const branch = node.predicate(scope.state) ? node.thenSteps : node.elseSteps;

    return this.walk(branch, scope);
  }

  private async runChoose(node: ChooseNode, scope: ExecutionScope): Promise<FlowEnding | undefined> {
    const choice = node.pick(scope.state);
    const branch = Object.hasOwn(node.branches, choice) ? node.branches[choice] : undefined;

    if (branch === undefined) {
      throw new Error(
        `the selector ${node.label} of workflow ${scope.workflowName} chose "${choice}", which has no branch; available branches: ${Object.keys(node.branches).join(", ")}`,
      );
    }

    return this.walk(branch, scope);
  }

  private async runEnd(node: EndNode, scope: ExecutionScope): Promise<FlowEnding> {
    if (node.part !== undefined) {
      const part = this.partInstance(node.part);
      const label = part.name ?? kebabName(node.part.name, "Step");
      const output = await this.runPart(part, label, scope.state);

      if (!(output instanceof WorkflowEnd)) {
        throw new Error(
          `the flow step ${label} is listed as an end of workflow ${scope.workflowName} and returned fields instead of ctx.end(result)`,
        );
      }

      return { result: output.result };
    }

    return { result: await node.fn?.(scope.state) };
  }

  private async runPool<T, R>(
    items: readonly T[],
    concurrency: number | undefined,
    worker: (item: T, index: number) => Promise<R>,
  ): Promise<readonly R[]> {
    if (items.length === 0) return [];

    const limit = concurrency === undefined ? items.length : Math.min(concurrency, items.length);
    const results: R[] = new Array(items.length);
    let cursor = 0;

    const runWorker = async (): Promise<void> => {
      while (cursor < items.length) {
        const current = cursor;

        cursor += 1;
        results[current] = await worker(items[current] as T, current);
      }
    };

    await Promise.all(Array.from({ length: limit }, () => runWorker()));

    return results;
  }

  private async runParallel(node: ParallelNode, scope: ExecutionScope): Promise<FlowEnding | undefined> {
    const entries = Object.entries(node.branches);

    const outcomes: readonly ParallelBranchOutcome[] = await this.runPool(
      entries,
      node.concurrency,
      async ([branchName, branchNodes]) => {
        const branchScope: ExecutionScope = { workflowName: scope.workflowName, state: scope.state, added: {} };
        const ending = await this.walk(branchNodes, branchScope);

        return { branchName, ending, added: branchScope.added };
      },
    );

    for (const outcome of outcomes) {
      if (outcome.ending !== undefined) return outcome.ending;
    }

    for (const outcome of outcomes) {
      if (node.scoped) {
        scope.state = { ...scope.state, [outcome.branchName]: outcome.added };
        scope.added = { ...scope.added, [outcome.branchName]: outcome.added };
      } else {
        scope.state = { ...scope.state, ...outcome.added };
        scope.added = { ...scope.added, ...outcome.added };
      }
    }

    return undefined;
  }

  private async runLoop(node: LoopNode, scope: ExecutionScope): Promise<FlowEnding | undefined> {
    let acc = node.init(scope.state);
    let iterations = 0;
    let stoppedBy: "condition" | "max" = "condition";

    while (node.whileFn(acc, scope.state)) {
      if (iterations >= node.max) {
        stoppedBy = "max";
        break;
      }

      iterations += 1;

      const iterScope: ExecutionScope = {
        workflowName: scope.workflowName,
        state: { ...scope.state, loop: acc },
        added: {},
      };

      const ending = await this.walk(node.body, iterScope);

      if (ending !== undefined) return ending;

      acc = node.next(iterScope.state);
    }

    const outcome: LoopOutcome<unknown> = { value: acc, iterations, stoppedBy };

    scope.state = { ...scope.state, [node.asKey]: outcome };
    scope.added = { ...scope.added, [node.asKey]: outcome };

    return undefined;
  }

  private async runForEach(node: ForEachNode, scope: ExecutionScope): Promise<FlowEnding | undefined> {
    const items = node.items(scope.state);

    const outcomes: readonly ForEachItemOutcome[] = await this.runPool(items, node.concurrency, async (item, index) => {
      const itemScope: ExecutionScope = {
        workflowName: scope.workflowName,
        state: { ...scope.state, item, index },
        added: {},
      };

      const ending = await this.walk(node.body, itemScope);

      return { ending, value: ending === undefined ? node.collect(itemScope.state) : undefined };
    });

    for (const outcome of outcomes) {
      if (outcome.ending !== undefined) return outcome.ending;
    }

    const collected = outcomes.map((outcome) => outcome.value);

    scope.state = { ...scope.state, [node.asKey]: collected };
    scope.added = { ...scope.added, [node.asKey]: collected };

    return undefined;
  }

  private async runTry(node: TryNode, scope: ExecutionScope): Promise<FlowEnding | undefined> {
    const entryState = scope.state;
    const tryScope: ExecutionScope = { workflowName: scope.workflowName, state: entryState, added: {} };

    try {
      const ending = await this.walk(node.body, tryScope);

      if (ending !== undefined) return ending;

      scope.state = { ...scope.state, ...tryScope.added };
      scope.added = { ...scope.added, ...tryScope.added };

      return undefined;
    } catch (error) {
      this.run.throwFailure();

      if (node.whenError !== undefined && !node.whenError(error)) throw error;

      const fallback = await node.catchFn(error, entryState);

      this.mergeOutput(scope, `catch(${node.label})`, fallback);

      return undefined;
    }
  }

  private async runRetry(node: RetryNode, scope: ExecutionScope): Promise<FlowEnding | undefined> {
    const entryState = scope.state;
    let lastError: unknown;

    for (let attempt = 1; attempt <= node.attempts; attempt += 1) {
      const attemptScope: ExecutionScope = { workflowName: scope.workflowName, state: entryState, added: {} };

      try {
        const ending = await this.walk(node.body, attemptScope);

        if (ending !== undefined) return ending;

        scope.state = { ...scope.state, ...attemptScope.added };
        scope.added = { ...scope.added, ...attemptScope.added };

        return undefined;
      } catch (error) {
        this.run.throwFailure();
        lastError = error;

        if (node.whenError !== undefined && !node.whenError(error)) throw error;

        if (attempt < node.attempts && node.backoffMs !== undefined && node.backoffMs > 0) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, node.backoffMs);
          });
        }
      }
    }

    throw lastError;
  }

  private async runFragment(node: FragmentNode, scope: ExecutionScope): Promise<FlowEnding | undefined> {
    const fragInput = node.inputMap === undefined ? scope.state : node.inputMap(scope.state);
    const fragScope: ExecutionScope = { workflowName: scope.workflowName, state: fragInput, added: {} };
    const ending = await this.walk(node.steps, fragScope);

    if (ending !== undefined) return ending;

    if (node.asKey !== undefined) {
      scope.state = { ...scope.state, [node.asKey]: fragScope.added };
      scope.added = { ...scope.added, [node.asKey]: fragScope.added };
    } else {
      scope.state = { ...scope.state, ...fragScope.added };
      scope.added = { ...scope.added, ...fragScope.added };
    }

    return undefined;
  }
}
