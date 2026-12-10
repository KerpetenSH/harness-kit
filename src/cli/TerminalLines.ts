import { createInterface, type Interface } from "node:readline";
import type { LineSource } from "./types/cli.ts";

/**
 * The lines typed into the terminal or piped into the program. Ctrl+C while a line is being answered tells the
 * listener; at the prompt it ends the input, as Ctrl+D does.
 */
export class TerminalLines implements LineSource {
  private readonly reader: Interface;
  private readonly waiting: string[] = [];
  private readonly listeners = new Set<() => void>();
  private resolve: ((line: string | undefined) => void) | undefined;
  private ended = false;

  public constructor() {
    this.reader = createInterface({ input: process.stdin, output: process.stdout });

    this.reader.on("line", (line) => this.take(line));
    this.reader.on("close", () => this.end());
    this.reader.on("SIGINT", () => this.interrupt());
  }

  public ask(prompt: string): Promise<string | undefined> {
    const next = this.waiting.shift();

    if (next !== undefined) return Promise.resolve(next);

    if (this.ended) return Promise.resolve(undefined);

    this.reader.setPrompt(prompt);
    this.reader.prompt();

    return new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  public onInterrupt(listener: () => void): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  public close(): void {
    this.reader.close();
  }

  private take(line: string): void {
    const { resolve } = this;

    if (resolve === undefined) {
      this.waiting.push(line);

      return;
    }

    this.resolve = undefined;
    resolve(line);
  }

  private end(): void {
    this.ended = true;
    this.resolve?.(undefined);
    this.resolve = undefined;
  }

  private interrupt(): void {
    if (this.listeners.size === 0) {
      this.reader.close();

      return;
    }

    for (const listener of this.listeners) listener();
  }
}
