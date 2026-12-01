import type { LanguageModel } from "ai";
import type { CacheMarker, Effort, EffortOptions, ModelSettings, Provider, SessionIdentity } from "./types/provider.ts";

export abstract class ProviderAdapter {
  public abstract readonly provider: Provider;
  public abstract readonly keyEnv: string | undefined;
  public readonly defaultBaseUrl: string;

  public constructor(defaultBaseUrl: string) {
    this.defaultBaseUrl = defaultBaseUrl;
  }

  public languageModel(settings: ModelSettings): Exclude<LanguageModel, string> {
    if (this.keyEnv !== undefined && settings.apiKey === "") throw new Error("the API key is empty");
    if (settings.model === "") throw new Error("the model name is empty");

    return this.create(settings, settings.baseUrl ?? this.defaultBaseUrl);
  }

  public cacheMarker(_settings: ModelSettings): CacheMarker | undefined {
    return undefined;
  }

  /**
   * What every request of one session carries so that the provider can tell that session apart, such as a prompt
   * cache key. `sessionId` is made by the session and stays the same for all of its requests. A provider that needs
   * none returns `undefined`, and its requests stay as they are.
   */
  public sessionIdentity(_sessionId: string): SessionIdentity | undefined {
    return undefined;
  }

  public abstract effortOptions(effort: Effort): EffortOptions;

  protected abstract create(settings: ModelSettings, baseURL: string): Exclude<LanguageModel, string>;
}
