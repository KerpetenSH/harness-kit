/** What a flow step returns by mistake: `count` is a getter of the prototype, which a plain record does not keep. */
export class Tally {
  private readonly lines: readonly string[];

  public constructor(lines: readonly string[]) {
    this.lines = lines;
  }

  public get count(): number {
    return this.lines.length;
  }
}
