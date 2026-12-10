import type { LineSource } from "../../src/index.ts";

export class ScriptedLines implements LineSource {
  public readonly prompts: string[] = [];
  public closed = 0;
  private readonly lines: string[];
  private readonly listeners = new Set<() => void>();

  public constructor(lines: readonly string[]) {
    this.lines = [...lines];
  }

  public get listening(): number {
    return this.listeners.size;
  }

  public ask(prompt: string): Promise<string | undefined> {
    this.prompts.push(prompt);

    return Promise.resolve(this.lines.shift());
  }

  public onInterrupt(listener: () => void): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  public interrupt(): void {
    for (const listener of this.listeners) listener();
  }

  public close(): void {
    this.closed++;
  }
}
