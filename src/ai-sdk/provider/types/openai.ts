export interface ReasoningExchange {
  readonly outbound: ReadonlyMap<number, string>;
  readonly streaming: boolean;
  inbound: string;
  inboundPresent: boolean;
}

export interface ChatRequestMessage {
  readonly role?: unknown;
  reasoning_content?: unknown;
}

export interface ChatRequestBody {
  readonly messages?: unknown;
}

export interface ChatChoiceMessage {
  readonly reasoning_content?: unknown;
}

export interface ChatChoice {
  readonly message?: ChatChoiceMessage;
  readonly delta?: ChatChoiceMessage;
}

export interface ChatResponseBody {
  readonly choices?: readonly ChatChoice[];
}

export interface TypedStreamPart {
  readonly type: string;
}

export interface ChatReasoningMarker {
  readonly present?: unknown;
}

export interface ChatReasoningOptions {
  readonly openaiChatReasoning?: ChatReasoningMarker;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
