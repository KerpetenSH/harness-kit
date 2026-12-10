/** The end of what an MCP server wrote to its error output while it started, for the error of a start that failed. */
export class StartupOutput {
  private readonly decoder = new TextDecoder();
  private readonly max: number;
  private tail = "";
  private ended = false;

  public constructor(max: number) {
    this.max = max;
  }

  public take(chunk: Uint8Array): void {
    if (!this.ended) this.add(this.decoder.decode(chunk, { stream: true }));
  }

  public add(text: string): void {
    this.tail = `${this.tail}${text}`.slice(-this.max);
  }

  /** The text kept so far, trimmed; nothing is kept from here on. */
  public end(): string {
    this.ended = true;

    return this.tail.trim();
  }
}
