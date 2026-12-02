import { createOpenRouter, type OpenRouterProviderOptions } from "@openrouter/ai-sdk-provider";
import { type LanguageModel, wrapLanguageModel } from "ai";
import { ProviderAdapter } from "./ProviderAdapter.ts";
import type { CallMessage, CallPrompt } from "./types/openrouter.ts";
import type { CacheMarker, Effort, EffortOptions, ModelSettings, SessionIdentity } from "./types/provider.ts";

/**
 * OpenRouter's Chat Completions API, which sends one model to one of several upstream providers.
 *
 * A prompt cache lives at one upstream provider, so every request of a session carries the session's id in the
 * `x-session-id` header. OpenRouter routes the requests with the same id to the same provider from the first
 * successful one on, where it would otherwise wait for a first cache hit, and Z.AI gets it as its cache affinity key.
 * A header is used and not the body field `session_id`, so that a server behind another base URL never sees a body
 * field it may refuse.
 *
 * On OpenRouter's own endpoint the session marks its messages with `cache_control`, which Anthropic and Alibaba need
 * for any caching, Gemini uses for its explicit cache, and a GPT-5.6 or later model gets as a cache breakpoint. The AI
 * SDK provider puts a mark on a tool message on each of its tool results, which would pass Anthropic's limit of four
 * marks after a step with several tool calls; so the mark moves to the message's last tool result.
 */
export class OpenRouterAdapter extends ProviderAdapter {
  private static readonly SESSION_HEADER = "x-session-id";

  public override readonly provider = "openrouter";
  public override readonly keyEnv = "OPENROUTER_API_KEY";

  public constructor(defaultBaseUrl = "https://openrouter.ai/api/v1") {
    super(defaultBaseUrl);
  }

  public override cacheMarker(settings: ModelSettings): CacheMarker | undefined {
    return settings.baseUrl === undefined ? { openrouter: { cacheControl: { type: "ephemeral" } } } : undefined;
  }

  public override sessionIdentity(sessionId: string): SessionIdentity {
    return { headers: { [OpenRouterAdapter.SESSION_HEADER]: sessionId }, providerOptions: {} };
  }

  public override effortOptions(effort: Effort): EffortOptions {
    if (effort === "max") throw new Error("OpenRouter has no `max` effort; the highest is `xhigh`");

    return { openrouter: { reasoning: { effort } } satisfies OpenRouterProviderOptions };
  }

  protected override create(settings: ModelSettings, baseURL: string): Exclude<LanguageModel, string> {
    const openrouter = createOpenRouter({ apiKey: settings.apiKey, baseURL });

    const model =
      settings.baseUrl === undefined && settings.zdr
        ? openrouter.chat(settings.model, { provider: { zdr: true } })
        : openrouter.chat(settings.model);

    return wrapLanguageModel({
      model,
      middleware: {
        transformParams: async ({ params }) => ({ ...params, prompt: this.oneMarkPerToolMessage(params.prompt) }),
      },
    });
  }

  private oneMarkPerToolMessage(prompt: CallPrompt): CallPrompt {
    return prompt.map((message) => this.markedOnLastResult(message));
  }

  private markedOnLastResult(message: CallMessage): CallMessage {
    const { cacheControl, ...rest } = message.providerOptions?.openrouter ?? {};

    if (message.role !== "tool" || cacheControl === undefined) return message;

    const last = message.content.findLastIndex((part) => part.type === "tool-result");

    if (last < 0) throw new Error("a tool message marked for the prompt cache has no tool result to carry the mark");

    const content = message.content.map((part, index) =>
      index === last
        ? {
            ...part,
            providerOptions: {
              ...part.providerOptions,
              openrouter: { ...part.providerOptions?.openrouter, cacheControl },
            },
          }
        : part,
    );

    return { ...message, content, providerOptions: { ...message.providerOptions, openrouter: rest } };
  }
}
