import type { ConversationTranscript, HarnessRun, HeldSession, TurnOptions, TurnRunner } from "./types/harness.ts";

/**
 * A conversation with a harness, from `HarnessBase.open`: one session that answers one message after the other and
 * keeps the turns before. Each turn is a harness run with its own limits; one message is answered at a time.
 */
export class Conversation {
  public readonly harness: string;
  private readonly answer: TurnRunner;
  private readonly resumed: ConversationTranscript | undefined;
  private held: HeldSession | undefined;
  private answered: number;
  private answering = false;

  public constructor(harness: string, answer: TurnRunner, resumed: ConversationTranscript | undefined) {
    this.harness = harness;
    this.answer = answer;
    this.resumed = resumed;
    this.answered = resumed?.turns ?? 0;
  }

  /** How many messages were answered, those of the transcript it was opened with included. */
  public get turns(): number {
    return this.answered;
  }

  public async send(message: string, options: TurnOptions): Promise<HarnessRun<string>> {
    if (this.answering) {
      throw new Error(
        `the conversation with the harness ${this.harness} is answering a message; send the next one when that reply is there`,
      );
    }

    this.answering = true;

    try {
      const record = this.held === undefined ? this.resumed?.session : undefined;
      const turn = await this.answer({ message, held: this.held, record }, options);

      this.held = turn.held ?? this.held;
      this.answered++;

      return turn.run;
    } finally {
      this.answering = false;
    }
  }

  /** The conversation as JSON; before its first message, the transcript it was opened with or `undefined`. */
  public transcript(): ConversationTranscript | undefined {
    const { held } = this;

    if (held === undefined) return this.resumed;

    if (held.session.record === undefined) {
      throw new Error(
        `the session of the conversation with the harness ${this.harness} has no record, so it cannot be saved`,
      );
    }

    return { harness: this.harness, turns: this.answered, session: held.session.record() };
  }
}
