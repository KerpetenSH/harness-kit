import type { LanguageModel } from "ai";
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
