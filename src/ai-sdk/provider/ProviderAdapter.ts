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
   * cache key. `sessionId` is made by the session and stays the same for all of its requests; `settings` are those the
   * session's model was made with; `AiSdkAdapter` always passes them. A provider that needs none returns `undefined`, and its requests stay as they are.
   */
  public sessionIdentity(_sessionId: string, _settings?: ModelSettings): SessionIdentity | undefined {
    return undefined;
  }

  /**
   * Whether every request of a session sends the final answer's output format, from the first tool step on. The final
   * answer then changes no part of the request that the provider's prompt cache keys on, and reads the prefix the tool
   * steps wrote, and the text the model ends the tool phase with is in the answer's format, so the session offers it
   * as the answer (`LlmSession.closingAnswer`) and a fitting one needs no final call. Only for an API that keys its
   * cache on the output format and lets the model call tools while a format is set, as the OpenAI Responses API does.
   * `false` unless a provider adapter says otherwise.
   */
  public formatOnEveryCall(_settings: ModelSettings): boolean {
    return false;
  }

  public abstract effortOptions(effort: Effort): EffortOptions;

  protected abstract create(settings: ModelSettings, baseURL: string): Exclude<LanguageModel, string>;
}
