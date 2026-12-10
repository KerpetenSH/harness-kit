/** Returns the bearer token for the next request; it refreshes the token when needed and throws when there is none. */
export type BearerToken = () => Promise<string>;

export interface ToolNamespace {
  readonly name: string;
  readonly description: string;
}

export interface ChatGptAdapterOptions {
  readonly token: BearerToken;
  readonly baseUrl?: string;
  readonly namespace?: ToolNamespace;
  readonly modelListTimeoutMs?: number;
}

/**
 * Why ChatGPT plan usage stopped a request: `usage_limit` and `usage_unavailable` come from the plan,
 * `unauthorized` from a token the API did not accept and `refused` from any other plan usage refusal.
 */
export type ChatGptErrorKind = "usage_limit" | "usage_unavailable" | "unauthorized" | "refused";

export interface ChatGptErrorInit {
  readonly kind: ChatGptErrorKind;
  readonly code: string | undefined;
  readonly status: number | undefined;
  readonly detail: string;
}

export interface ChatGptModel {
  readonly slug: string;
  readonly displayName: string;
}

export interface ErrorFacts {
  readonly code: string | undefined;
  readonly status: number | undefined;
  readonly detail: string;
}

export interface ModelListBody {
  readonly models?: unknown;
}

export interface IncompleteEvent {
  readonly response?: { readonly incomplete_details?: { readonly reason?: unknown } };
}
