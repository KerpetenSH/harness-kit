import {
  createOpenAI,
  type OpenAILanguageModelChatOptions,
  type OpenAILanguageModelResponsesOptions,
} from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import { ProviderAdapter } from "./ProviderAdapter.ts";
import { cachesAtBreakpoints } from "./provider-utils.ts";
import type { CacheMarker, Effort, EffortOptions, ModelSettings, SessionIdentity } from "./types/provider.ts";

/**
 * OpenAI's own endpoint through the Responses API, or any other base URL through Chat Completions.
 *
 * On OpenAI's own endpoint the prompt cache is set up by the model's generation. A GPT-5.6 or later model gets an
 * explicit cache breakpoint at the end of the system message, so that the sessions that share the system text and the
 * tools read that prefix from the cache instead of writing it each; the AI SDK reads a breakpoint from a message's own
 * options only on the system message, and OpenAI's implicit breakpoint covers the latest message of every request.
 * These models need no `prompt_cache_key` to reach their cache, and one key per session would keep the sessions from
 * sharing the system prefix, so they get none. An earlier model, or a name that is no `gpt-` name, gets the
 * session's id as `prompt_cache_key` on every request of the session instead, so that the requests of a session are
 * routed to the machine that holds its cache and parallel sessions with the same prefix do not crowd one machine.
 *
 * Another base URL gets neither: an OpenAI-compatible server caches by prompt prefix on its own and may refuse a field
 * it does not know. A base URL that is the adapter's own endpoint counts as no base URL. The endpoint the adapter is
 * made with is taken to be OpenAI's own: a proxy given to the constructor gets what OpenAI gets.
 */
export class OpenAiAdapter extends ProviderAdapter {
  public override readonly provider = "openai";
  public override readonly keyEnv = "OPENAI_API_KEY";

  public constructor(defaultBaseUrl = "https://api.openai.com/v1") {
    super(defaultBaseUrl);
  }

  /** The default endpoint is the Responses API; another base URL gets Chat Completions and no format on its tool steps. */
  public override formatOnEveryCall(settings: ModelSettings): boolean {
    return this.ownEndpoint(settings);
  }

  public override cacheMarker(settings: ModelSettings): CacheMarker | undefined {
    if (!this.atBreakpoints(settings)) return undefined;

    return { openai: { promptCacheBreakpoint: { mode: "explicit" } } };
  }

  /** Without `settings`, as a caller of the earlier one-argument form calls it, nothing is carried. */
  public override sessionIdentity(sessionId: string, settings?: ModelSettings): SessionIdentity | undefined {
    if (settings === undefined || !this.ownEndpoint(settings) || this.atBreakpoints(settings)) return undefined;

    return {
      headers: {},
      providerOptions: { openai: { promptCacheKey: sessionId } satisfies OpenAILanguageModelResponsesOptions },
    };
  }

  public override effortOptions(effort: Effort): EffortOptions {
    return {
      openai: { reasoningEffort: effort, reasoningSummary: null } satisfies OpenAILanguageModelChatOptions &
        OpenAILanguageModelResponsesOptions,
    };
  }

  protected override create(settings: ModelSettings, baseURL: string): Exclude<LanguageModel, string> {
    const openai = createOpenAI({ apiKey: settings.apiKey, baseURL });

    return this.ownEndpoint(settings) ? openai(settings.model) : openai.chat(settings.model);
  }

  private atBreakpoints(settings: ModelSettings): boolean {
    return this.ownEndpoint(settings) && cachesAtBreakpoints(settings.model);
  }

  /**
   * Whether the requests go to the adapter's own endpoint, the one it was made with: no base URL is set, or the one set
   * is that endpoint, with or without a trailing slash.
   */
  private ownEndpoint(settings: ModelSettings): boolean {
    if (settings.baseUrl === undefined) return true;

    return settings.baseUrl.replace(/\/+$/, "") === this.defaultBaseUrl.replace(/\/+$/, "");
  }
}
