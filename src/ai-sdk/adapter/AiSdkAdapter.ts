import type { LlmAdapter, LlmSession, SessionInput } from "../../llm/types/llm.ts";
import { AnthropicAdapter } from "../provider/AnthropicAdapter.ts";
import { OpenAiAdapter } from "../provider/OpenAiAdapter.ts";
import { OpenRouterAdapter } from "../provider/OpenRouterAdapter.ts";
import type { ProviderAdapter } from "../provider/ProviderAdapter.ts";
import type { KeyedProviderAdapter, KeyProvider, Provider } from "../provider/types/provider.ts";
import { AiSdkSession } from "./AiSdkSession.ts";
import type { AiSdkAdapterOptions, AiSdkSettings, SessionOptions } from "./types/adapter.ts";

export class AiSdkAdapter implements LlmAdapter {
  public static readonly ADAPTERS: Readonly<Record<KeyProvider, KeyedProviderAdapter>> = {
    anthropic: new AnthropicAdapter(),
    openai: new OpenAiAdapter(),
    openrouter: new OpenRouterAdapter(),
  };

  private static readonly DEFAULT_MAX_RETRIES = 2;

  public readonly provider: Provider;
  public readonly model: string;
  private readonly session: SessionOptions;
  private readonly windowLookup: ((signal: AbortSignal) => Promise<number | undefined>) | undefined;

  public constructor(options: AiSdkAdapterOptions) {
    const { maxOutputTokens } = options;

    if (maxOutputTokens !== undefined && (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1)) {
      throw new Error("maxOutputTokens must be a positive whole number");
    }

    this.provider = options.provider;
    this.model = options.modelId;
    this.windowLookup = options.contextWindow;

    this.session = {
      model: options.model,
      maxOutputTokens,
      cache: options.cache,
      effort: options.effort,
      maxRetries: options.maxRetries ?? AiSdkAdapter.DEFAULT_MAX_RETRIES,
      identity: options.identity,
      formatOnEveryCall: options.formatOnEveryCall ?? false,
      streamsEveryCall: options.streamsEveryCall ?? false,
    };
  }

  public static fromSettings(
    settings: AiSdkSettings,
    adapter: ProviderAdapter = AiSdkAdapter.adapterFor(settings.provider),
  ): AiSdkAdapter {
    const model = adapter.languageModel(settings);
    const cache = adapter.cacheMarker(settings);

    return new AiSdkAdapter({
      model,
      provider: settings.provider,
      modelId: settings.model,
      ...(settings.maxOutputTokens === undefined ? {} : { maxOutputTokens: settings.maxOutputTokens }),
      ...(cache === undefined ? {} : { cache }),
      ...(settings.effort === undefined ? {} : { effort: adapter.effortOptions(settings.effort) }),
      ...(settings.maxRetries === undefined ? {} : { maxRetries: settings.maxRetries }),
      identity: (sessionId) => adapter.sessionIdentity(sessionId, settings),
      formatOnEveryCall: adapter.formatOnEveryCall(settings),
      streamsEveryCall: adapter.streamsEveryCall(),
      contextWindow: (signal) => adapter.contextWindow(settings, signal),
    });
  }

  private static adapterFor(provider: Provider): ProviderAdapter {
    if (provider === "chatgpt") throw new Error("the chatgpt provider needs a ChatGptAdapter with a token source");

    return AiSdkAdapter.ADAPTERS[provider];
  }

  public contextWindow(signal: AbortSignal): Promise<number | undefined> {
    return this.windowLookup === undefined ? Promise.resolve(undefined) : this.windowLookup(signal);
  }

  public start(input: SessionInput): LlmSession {
    return new AiSdkSession(this.session, input);
  }
}
