import type { LanguageModel, ModelMessage, StepResult, ToolSet } from "ai";
import type { LlmToolResult } from "../../../llm/types/llm.ts";
import type {
  CacheMarker,
  EffortOptions,
  ModelSettings,
  Provider,
  SessionIdentitySource,
} from "../../provider/types/provider.ts";

export interface AiSdkAdapterOptions {
  readonly model: Exclude<LanguageModel, string>;
  readonly provider: Provider;
  readonly modelId: string;
  readonly maxOutputTokens?: number;
  readonly cache?: CacheMarker;
  readonly effort?: EffortOptions;
  readonly maxRetries?: number;
  /**
   * Makes what every request of a session carries from the id the session makes for itself; without it nothing is
   * added. `AiSdkAdapter.fromSettings` sets it to the provider adapter's `sessionIdentity`.
   */
  readonly identity?: SessionIdentitySource;
  /**
   * Whether every request of a session sends the final answer's output format from the first tool step on, when the
   * session knows it at the start (`SessionInput.output`); the session then offers the text the model ends the tool
   * phase with as the answer (`closingAnswer`). `false` unless set; `AiSdkAdapter.fromSettings` sets it to the provider
   * adapter's `formatOnEveryCall`.
   */
  readonly formatOnEveryCall?: boolean;
  /**
   * Whether the model already reads a stream for every call and hands its text on itself. `false` unless set;
   * `AiSdkAdapter.fromSettings` sets it to the provider adapter's `streamsEveryCall`.
   */
  readonly streamsEveryCall?: boolean;
  /** Asks the underlying provider for the model's context window in tokens. */
  readonly contextWindow?: (signal: AbortSignal) => Promise<number | undefined>;
}

export interface AiSdkSettings extends ModelSettings {
  readonly maxRetries?: number;
}

export interface SessionOptions {
  readonly model: Exclude<LanguageModel, string>;
  readonly maxOutputTokens: number | undefined;
  readonly cache: CacheMarker | undefined;
  readonly effort: EffortOptions | undefined;
  readonly maxRetries: number;
  readonly identity: SessionIdentitySource | undefined;
  readonly formatOnEveryCall: boolean;
  readonly streamsEveryCall: boolean;
}

export interface RecordedSession {
  readonly messages: readonly ModelMessage[];
  readonly stableEnd: number;
  readonly activeBackground?: number | undefined;
}

export interface CacheOptions {
  readonly providerOptions?: CacheMarker;
}

export interface ToolExecuteOptions {
  toolCallId: string;
}

export interface ToolOutputOptions {
  output: LlmToolResult;
}

/** The text the model ended the tool phase with, as the final call would read it, and the step that wrote it. */
export interface ClosingStep {
  readonly text: string;
  readonly step: StepResult<ToolSet>;
}

/**
 * One user message or one step of a transcript. `renders` holds a step at three levels of detail: whole, with its
 * tool results cut, and without them. A user message has the same text at every level.
 */
export interface TranscriptUnit {
  readonly step: boolean;
  readonly renders: readonly string[];
}

export interface SummaryPayload {
  readonly messages: ModelMessage[];
  readonly sentChars: number;
}
