import type { JSONValue } from "ai";
import type { ProviderAdapter } from "../ProviderAdapter.ts";

export type Provider = "anthropic" | "openai" | "openrouter" | "chatgpt";

/** The providers that take an API key. */
export type KeyProvider = Exclude<Provider, "chatgpt">;

export type CacheMarker = Record<string, Record<string, JSONValue>>;

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export type EffortOptions = Record<string, Record<string, JSONValue>>;

/** What a provider adds to every request of one session so that it can tell that session's requests apart. */
export interface SessionIdentity {
  readonly headers: Record<string, string>;
  readonly providerOptions: Record<string, Record<string, JSONValue>>;
}

/** Turns the id a session made for itself into what the provider sends with each of its requests. */
export type SessionIdentitySource = (sessionId: string) => SessionIdentity | undefined;

export interface ModelSettings {
  readonly provider: Provider;
  readonly model: string;
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly zdr: boolean;
  readonly effort?: Effort;
  readonly maxOutputTokens?: number;
}

export type KeyedProviderAdapter = ProviderAdapter & { readonly keyEnv: string };

/** What the Anthropic Models API says about one model; `max_input_tokens` is the size of its context window. */
export interface AnthropicModelBody {
  readonly max_input_tokens?: unknown;
}

export interface OpenRouterModelListBody {
  readonly data?: unknown;
}

export interface OpenRouterModelEntry {
  readonly id?: unknown;
  readonly context_length?: unknown;
}
