import { getOwnTypedMetadata } from "@asenajs/ioc";
import { KitKinds } from "../container/KitKinds.ts";
import { kebabName } from "../harness-kit-utils.ts";
import type { AnyRunnableFlow, FlowDescription, FlowNode, FlowPlace, TreeEntry } from "./types/flow.ts";
import type { AnyWorkflowSpec, PartClass } from "./types/workflow.ts";
import { workflowSpec } from "./Workflow.decorator.ts";
import { stepsToNodes } from "./workflow-utils.ts";

/**
 * Inspects a workflow class (`steps` or `flow`) or runnable flow AST: prints an ASCII tree, generates a Mermaid
 * flowchart, and enumerates every step class and nested `@Workflow` with its exact place.
 */
export class FlowTree {
  private readonly target: PartClass | AnyRunnableFlow;

  public constructor(target: PartClass | AnyRunnableFlow) {
    this.target = target;
  }

  /** Renders the declared flow as an ASCII tree. */
  public print(): string {
    return this.lines().join("\n");
  }

  /** Returns the lines of the ASCII tree. */
  public lines(): readonly string[] {
    const root = this.rootEntry();

    return [root.label, ...this.drawn(root.children, "")];
  }

  /** Renders the declared flow as a Mermaid `flowchart TD` diagram. */
  public mermaid(): string {
    const { name, nodes, hasFinish } = this.describeTarget(this.target);
    const lines: string[] = ["flowchart TD"];
    let seq = 0;

    const nextId = (prefix: string): string => {
      seq += 1;

      return `${prefix}_${seq}`;
    };

    const clean = (text: string): string => text.replaceAll('"', "'");
    const startId = nextId("start");

    lines.push(`  ${startId}(["${clean(name)}"])`);

    const buildChain = (chainNodes: readonly FlowNode[], incoming: readonly string[]): readonly string[] => {
      let tails = incoming;

      for (const node of chainNodes) {
        if (tails.length === 0) break;

        tails = addNode(node, tails);
      }

      return tails;
    };

    const connectAll = (fromIds: readonly string[], toId: string, edgeLabel?: string): void => {
      for (const fromId of fromIds) {
        if (edgeLabel === undefined) lines.push(`  ${fromId} --> ${toId}`);
        else lines.push(`  ${fromId} -->|"${clean(edgeLabel)}"| ${toId}`);
      }
    };

    const addNode = (node: FlowNode, incoming: readonly string[]): readonly string[] => {
      switch (node.kind) {
        case "step": {
          const id = nextId("step");
          const nested = this.nestedSpec(node.part);
          const baseName = nested !== undefined ? `${nested.name} (workflow)` : kebabName(node.part.name, "Step");
          const label = node.asKey === undefined ? baseName : `${baseName} as ${node.asKey}`;

          lines.push(`  ${id}["${clean(label)}"]`);
          connectAll(incoming, id);

          return [id];
        }
        case "derive": {
          const id = nextId("derive");

          lines.push(`  ${id}["derive: ${clean(node.name)}"]`);
          connectAll(incoming, id);

          return [id];
        }
        case "when": {
          const condId = nextId("when");
          const joinId = nextId("join");

          lines.push(`  ${condId}{"${clean(node.label)}?"}`);
          connectAll(incoming, condId);
          lines.push(`  ${joinId}(( ))`);

          if (node.steps.length === 0) {
            lines.push(`  ${condId} -->|"yes"| ${joinId}`);
          } else {
            const firstBranchId = nextId("branch");

            lines.push(`  ${firstBranchId}(( ))`);
            lines.push(`  ${condId} -->|"yes"| ${firstBranchId}`);
            connectAll(buildChain(node.steps, [firstBranchId]), joinId);
          }

          lines.push(`  ${condId} -->|"no"| ${joinId}`);

          return [joinId];
        }
        case "if-else": {
          const condId = nextId("if");
          const joinId = nextId("join");

          lines.push(`  ${condId}{"${clean(node.label)}?"}`);
          connectAll(incoming, condId);

          const thenGate = nextId("then");
          const elseGate = nextId("else");

          lines.push(`  ${thenGate}(( ))`);
          lines.push(`  ${elseGate}(( ))`);
          lines.push(`  ${condId} -->|"yes"| ${thenGate}`);
          lines.push(`  ${condId} -->|"no"| ${elseGate}`);

          const thenTails = buildChain(node.thenSteps, [thenGate]);
          const elseTails = buildChain(node.elseSteps, [elseGate]);
          const allTails = [...thenTails, ...elseTails];

          if (allTails.length === 0) return [];

          lines.push(`  ${joinId}(( ))`);
          connectAll(allTails, joinId);

          return [joinId];
        }
        case "choose": {
          const selId = nextId("choose");
          const joinId = nextId("join");
          const goingTails: string[] = [];

          lines.push(`  ${selId}{"choose: ${clean(node.label)}"}`);
          connectAll(incoming, selId);

          for (const [choice, branchNodes] of Object.entries(node.branches)) {
            const gateId = nextId("case");

            lines.push(`  ${gateId}(( ))`);
            lines.push(`  ${selId} -->|"${clean(choice)}"| ${gateId}`);
            goingTails.push(...buildChain(branchNodes, [gateId]));
          }

          if (goingTails.length === 0) return [];

          lines.push(`  ${joinId}(( ))`);
          connectAll(goingTails, joinId);

          return [joinId];
        }
        case "end": {
          const endId = nextId("end");
          const label = node.part === undefined ? `end: ${node.label}` : `end: ${kebabName(node.part.name, "Step")}`;

          lines.push(`  ${endId}(["${clean(label)}"])`);
          connectAll(incoming, endId);

          return [];
        }
        case "parallel": {
          const forkId = nextId("fork");
          const joinId = nextId("pjoin");
          const mode = node.scoped ? "parallelScoped" : "parallel";

          lines.push(`  ${forkId}[["${mode}: ${clean(node.label)}"]]`);
          connectAll(incoming, forkId);
          lines.push(`  ${joinId}[["join: ${clean(node.label)}"]]`);

          for (const [branchName, branchNodes] of Object.entries(node.branches)) {
            const gateId = nextId("par");

            lines.push(`  ${gateId}(( ))`);
            lines.push(`  ${forkId} -->|"${clean(branchName)}"| ${gateId}`);
            connectAll(buildChain(branchNodes, [gateId]), joinId);
          }

          return [joinId];
        }
        case "loop": {
          const checkId = nextId("loop");
          const doneId = nextId("loop_done");

          lines.push(`  ${checkId}{"loop: ${clean(node.label)} (max ${node.max})"}`);
          connectAll(incoming, checkId);

          const bodyGate = nextId("iter");

          lines.push(`  ${bodyGate}(( ))`);
          lines.push(`  ${checkId} -->|"continue"| ${bodyGate}`);
          connectAll(buildChain(node.body, [bodyGate]), checkId, "next");
          lines.push(`  ${doneId}(( ))`);
          lines.push(`  ${checkId} -->|"exit"| ${doneId}`);

          return [doneId];
        }
        case "for-each": {
          const startEach = nextId("each");
          const joinEach = nextId("each_done");

          lines.push(`  ${startEach}[["forEach: ${clean(node.label)} -> ${clean(node.asKey)}"]]`);
          connectAll(incoming, startEach);

          const bodyTails = buildChain(node.body, [startEach]);

          lines.push(`  ${joinEach}[["collect: ${clean(node.asKey)}"]]`);
          connectAll(bodyTails, joinEach);

          return [joinEach];
        }
        case "try": {
          const tryGate = nextId("try");
          const catchId = nextId("catch");
          const joinId = nextId("try_join");

          lines.push(`  ${tryGate}["try: ${clean(node.label)}"]`);
          connectAll(incoming, tryGate);

          const bodyTails = buildChain(node.body, [tryGate]);

          lines.push(`  ${catchId}["catch: ${clean(node.label)}"]`);
          lines.push(`  ${tryGate} -.->|"error"| ${catchId}`);
          lines.push(`  ${joinId}(( ))`);
          connectAll([...bodyTails, catchId], joinId);

          return [joinId];
        }
        case "retry": {
          const retryId = nextId("retry");
          const doneId = nextId("retry_done");

          lines.push(`  ${retryId}["retry ${node.attempts}x: ${clean(node.label)}"]`);
          connectAll(incoming, retryId);

          const bodyTails = buildChain(node.body, [retryId]);

          lines.push(`  ${doneId}(( ))`);
          connectAll(bodyTails, doneId);

          return [doneId];
        }
        case "fragment": {
          const fragId = nextId("frag");
          const fragLabel = node.asKey === undefined ? `use: ${node.name}` : `use: ${node.name} as ${node.asKey}`;

          lines.push(`  ${fragId}["${clean(fragLabel)}"]`);
          connectAll(incoming, fragId);

          return buildChain(node.steps, [fragId]);
        }
      }
    };

    const finalTails = buildChain(nodes, [startId]);

    if (hasFinish && finalTails.length > 0 && !this.nodesAlwaysEnd(nodes)) {
      const finishId = nextId("finish");

      lines.push(`  ${finishId}(["finish"])`);
      connectAll(finalTails, finishId);
    }

    return lines.join("\n");
  }

  /**
   * Lists every `PartClass` (steps and nested workflows) declared directly in this workflow's AST with its place
   * description, without descending into a nested workflow's own internal steps.
   */
  public places(): readonly FlowPlace[] {
    const { nodes } = this.describeTarget(this.target);

    return this.placed(nodes, "");
  }

  private nestedSpec(part: PartClass): AnyWorkflowSpec | undefined {
    return getOwnTypedMetadata<boolean>(KitKinds.WORKFLOW, part) === true ? workflowSpec(part) : undefined;
  }

  private describeTarget(target: PartClass | AnyRunnableFlow): FlowDescription {
    if (typeof target === "function") {
      const spec = workflowSpec(target);

      return this.describeSpec(spec);
    }

    const fragmentName =
      "fragmentName" in target && typeof target.fragmentName === "string" ? target.fragmentName : "flow";

    return { name: fragmentName, nodes: target.nodes, hasFinish: target.finishFn !== undefined };
  }

  private describeSpec(spec: AnyWorkflowSpec): FlowDescription {
    if (spec.flow !== undefined) {
      return { name: spec.name ?? "workflow", nodes: spec.flow.nodes, hasFinish: spec.flow.finishFn !== undefined };
    }

    if (spec.steps !== undefined) {
      return { name: spec.name, nodes: stepsToNodes(spec.steps), hasFinish: true };
    }

    return { name: spec.name, nodes: [], hasFinish: true };
  }

  private rootEntry(): TreeEntry {
    const { name, nodes, hasFinish } = this.describeTarget(this.target);
    const visited = new Set<PartClass>();

    if (typeof this.target === "function") visited.add(this.target);

    return this.flowEntry(name, nodes, hasFinish, visited);
  }

  private flowEntry(label: string, nodes: readonly FlowNode[], hasFinish: boolean, visited: Set<PartClass>): TreeEntry {
    const children = nodes.map((node) => this.entry(node, visited));
    const ends = this.nodesAlwaysEnd(nodes);

    return {
      label,
      children: !hasFinish || ends ? children : [...children, { label: "finish", children: [] }],
    };
  }

  private nodesAlwaysEnd(nodes: readonly FlowNode[]): boolean {
    return nodes.some((node) => {
      if (node.kind === "end") return true;

      if (node.kind === "if-else") {
        return this.nodesAlwaysEnd(node.thenSteps) && this.nodesAlwaysEnd(node.elseSteps);
      }

      if (node.kind === "choose") {
        return Object.values(node.branches).every((branch) => this.nodesAlwaysEnd(branch));
      }

      if (node.kind === "retry") return this.nodesAlwaysEnd(node.body);

      return false;
    });
  }

  private entry(node: FlowNode, visited: Set<PartClass>): TreeEntry {
    switch (node.kind) {
      case "step": {
        const nested = this.nestedSpec(node.part);

        if (nested !== undefined && !visited.has(node.part)) {
          visited.add(node.part);

          const suffix = node.asKey === undefined ? " (workflow)" : ` (workflow as ${node.asKey})`;
          const described = this.describeSpec(nested);
          const result = this.flowEntry(`${nested.name}${suffix}`, described.nodes, described.hasFinish, visited);

          visited.delete(node.part);

          return result;
        }

        const baseName = nested !== undefined ? `${nested.name} (workflow)` : kebabName(node.part.name, "Step");
        const label = node.asKey === undefined ? baseName : `${baseName} (as ${node.asKey})`;

        return { label, children: [] };
      }
      case "derive":
        return { label: `derive ${node.name}`, children: [] };
      case "when":
        return { label: `when ${node.label}`, children: node.steps.map((step) => this.entry(step, visited)) };
      case "if-else":
        return {
          label: `if ${node.label}`,
          children: [
            {
              label: node.thenSteps.length === 0 ? "yes: nothing" : "yes:",
              children: node.thenSteps.map((step) => this.entry(step, visited)),
            },
            {
              label: node.elseSteps.length === 0 ? "no: nothing" : "no:",
              children: node.elseSteps.map((step) => this.entry(step, visited)),
            },
          ],
        };
      case "choose":
        return {
          label: `choose ${node.label}`,
          children: Object.entries(node.branches).map(([choice, branch]) => ({
            label: branch.length === 0 ? `${choice}: nothing` : `${choice}:`,
            children: branch.map((step) => this.entry(step, visited)),
          })),
        };
      case "end": {
        const label = node.part === undefined ? `end: ${node.label}` : `end: ${kebabName(node.part.name, "Step")}`;

        return { label, children: [] };
      }
      case "parallel": {
        const kindLabel = node.scoped ? "parallelScoped" : "parallel";
        const limit = node.concurrency === undefined ? "" : ` (concurrency ${node.concurrency})`;

        return {
          label: `${kindLabel} ${node.label}${limit}`,
          children: Object.entries(node.branches).map(([branchName, branch]) => ({
            label: `${branchName}:`,
            children: branch.map((step) => this.entry(step, visited)),
          })),
        };
      }
      case "loop":
        return {
          label: `loop ${node.label} (max ${node.max} -> ${node.asKey})`,
          children: node.body.map((step) => this.entry(step, visited)),
        };
      case "for-each": {
        const limit = node.concurrency === undefined ? "" : ` (concurrency ${node.concurrency})`;

        return {
          label: `forEach ${node.label}${limit} -> ${node.asKey}`,
          children: node.body.map((step) => this.entry(step, visited)),
        };
      }
      case "try":
        return {
          label: `try ${node.label}`,
          children: [
            { label: "body:", children: node.body.map((step) => this.entry(step, visited)) },
            { label: "catch", children: [] },
          ],
        };
      case "retry":
        return {
          label: `retry ${node.label} (${node.attempts}x)`,
          children: node.body.map((step) => this.entry(step, visited)),
        };
      case "fragment": {
        const label = node.asKey === undefined ? `use ${node.name}` : `use ${node.name} (as ${node.asKey})`;

        return { label, children: node.steps.map((step) => this.entry(step, visited)) };
      }
    }
  }

  private drawn(entries: readonly TreeEntry[], prefix: string): readonly string[] {
    return entries.flatMap((entry, index) => {
      const last = index === entries.length - 1;

      return [
        `${prefix}${last ? "└─ " : "├─ "}${entry.label}`,
        ...this.drawn(entry.children, `${prefix}${last ? "   " : "│  "}`),
      ];
    });
  }

  private placed(nodes: readonly FlowNode[], place: string): readonly FlowPlace[] {
    return nodes.flatMap((node) => this.placesOfNode(node, place));
  }

  private placesOfNode(node: FlowNode, place: string): readonly FlowPlace[] {
    const inside = (more: string): string => (place === "" ? `in ${more}` : `${place}, ${more}`);

    switch (node.kind) {
      case "step":
        return [{ part: node.part, place }];
      case "derive":
        return [];
      case "when":
        return this.placed(node.steps, inside(`when ${node.label}`));
      case "if-else":
        return [
          ...this.placed(node.thenSteps, inside(`if ${node.label}: yes`)),
          ...this.placed(node.elseSteps, inside(`if ${node.label}: no`)),
        ];
      case "choose":
        return Object.entries(node.branches).flatMap(([choice, branch]) =>
          this.placed(branch, inside(`choose ${node.label}: ${choice}`)),
        );
      case "end":
        return node.part === undefined ? [] : [{ part: node.part, place: inside("an end") }];
      case "parallel":
        return Object.entries(node.branches).flatMap(([branchName, branch]) =>
          this.placed(branch, inside(`parallel ${node.label}: ${branchName}`)),
        );
      case "loop":
        return this.placed(node.body, inside(`loop ${node.label}`));
      case "for-each":
        return this.placed(node.body, inside(`forEach ${node.label}`));
      case "try":
        return this.placed(node.body, inside(`try ${node.label}`));
      case "retry":
        return this.placed(node.body, inside(`retry ${node.label}`));
      case "fragment":
        return this.placed(node.steps, inside(`fragment ${node.name}`));
    }
  }
}
