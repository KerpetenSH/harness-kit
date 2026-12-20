import { AsyncLocalStorage } from "node:async_hooks";
import { type LanguageModel, type LanguageModelMiddleware, wrapLanguageModel } from "ai";
import type {
  ChatReasoningOptions,
  ChatRequestBody,
  ChatRequestMessage,
  ChatResponseBody,
  FetchLike,
  ReasoningExchange,
  TypedStreamPart,
} from "./types/openai.ts";
import type { CallPrompt } from "./types/openrouter.ts";

/**
 * Carries `reasoning_content` across Chat Completions turns on OpenAI-compatible servers that expose thinking on
 * assistant messages. Each call runs in its own async context so parallel sessions sharing one model never mix.
 */
export class ChatReasoning {
  private static readonly STREAM_ID = "reasoning-0";
  private static readonly DATA_FIELD = "data";
  private static readonly DATA_PREFIX = "data:";
  private static readonly DONE_SENTINEL = "[DONE]";
  private static readonly PROVENANCE = { openaiChatReasoning: { present: true } };

  private readonly context = new AsyncLocalStorage<ReasoningExchange>();
  private readonly baseFetch: FetchLike | undefined;

  public constructor(baseFetch?: FetchLike) {
    this.baseFetch = baseFetch;
  }

  public readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const active = this.context.getStore();
    const requestInit = active === undefined ? init : this.withOutboundReasoning(init, active.outbound);
    const transport = this.baseFetch ?? globalThis.fetch;
    const response = await transport(input, requestInit);

    if (active === undefined || !active.streaming || !response.ok || response.body === null) {
      return response;
    }

    return new Response(this.tapEventStream(response.body, active), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };

  public wrap(model: Exclude<LanguageModel, string>): Exclude<LanguageModel, string> {
    const middleware: LanguageModelMiddleware = {
      specificationVersion: "v3",
      wrapGenerate: async ({ doGenerate, params }) => {
        const exchange: ReasoningExchange = {
          outbound: this.outboundReasoning(params.prompt),
          streaming: false,
          inbound: "",
          inboundPresent: false,
        };

        const result = await this.context.run(exchange, doGenerate);

        if (result.content.some((part) => part.type === "reasoning")) return result;

        const reasoning = this.responseReasoning(result.response?.body);

        if (reasoning === undefined) return result;

        return {
          ...result,
          content: [
            { type: "reasoning", text: reasoning, providerMetadata: ChatReasoning.PROVENANCE },
            ...result.content,
          ],
        };
      },
      wrapStream: async ({ doStream, params }) => {
        const exchange: ReasoningExchange = {
          outbound: this.outboundReasoning(params.prompt),
          streaming: true,
          inbound: "",
          inboundPresent: false,
        };

        const result = await this.context.run(exchange, doStream);

        return { ...result, stream: this.injectStreamReasoning(result.stream, exchange) };
      },
    };

    return wrapLanguageModel({ model, middleware });
  }

  private outboundReasoning(prompt: CallPrompt): ReadonlyMap<number, string> {
    const map = new Map<number, string>();
    let assistantIndex = 0;

    for (const message of prompt) {
      if (message.role !== "assistant") continue;

      let present = false;
      let reasoning = "";

      for (const part of message.content) {
        if (part.type === "reasoning" && this.hasProvenance(part.providerOptions)) {
          present = true;
          reasoning += part.text;
        }
      }

      if (present) map.set(assistantIndex, reasoning);

      assistantIndex++;
    }

    return map;
  }

  private hasProvenance(options: unknown): boolean {
    if (typeof options !== "object" || options === null) return false;

    return (options as ChatReasoningOptions).openaiChatReasoning?.present === true;
  }

  private withOutboundReasoning(
    init: RequestInit | undefined,
    outbound: ReadonlyMap<number, string>,
  ): RequestInit | undefined {
    if (outbound.size === 0 || typeof init?.body !== "string") return init;

    const parsed = JSON.parse(init.body) as ChatRequestBody;

    if (!Array.isArray(parsed.messages)) return init;

    let assistantIndex = 0;
    let changed = false;

    for (const entry of parsed.messages) {
      if (typeof entry !== "object" || entry === null) continue;

      const message = entry as ChatRequestMessage;

      if (message.role !== "assistant") continue;

      const reasoning = outbound.get(assistantIndex);

      if (reasoning !== undefined && message.reasoning_content === undefined) {
        message.reasoning_content = reasoning;
        changed = true;
      }

      assistantIndex++;
    }

    return changed ? { ...init, body: JSON.stringify(parsed) } : init;
  }

  private responseReasoning(body: unknown): string | undefined {
    if (typeof body !== "object" || body === null) return undefined;

    const reasoning = (body as ChatResponseBody).choices?.[0]?.message?.reasoning_content;

    return typeof reasoning === "string" ? reasoning : undefined;
  }

  private tapEventStream(body: ReadableStream<Uint8Array>, exchange: ReasoningExchange): ReadableStream<Uint8Array> {
    const decoder = new TextDecoder();
    const dataLines: string[] = [];
    let buffer = "";

    const dispatch = (): void => {
      if (dataLines.length === 0) return;

      const payload = dataLines.join("\n");

      dataLines.length = 0;

      const trimmed = payload.trim();

      if (trimmed === "" || trimmed === ChatReasoning.DONE_SENTINEL) return;

      const parsed = JSON.parse(payload) as unknown;

      if (typeof parsed !== "object" || parsed === null) return;

      const delta = (parsed as ChatResponseBody).choices?.[0]?.delta?.reasoning_content;

      if (typeof delta === "string") {
        exchange.inboundPresent = true;
        exchange.inbound += delta;
      }
    };

    const consumeLine = (line: string): void => {
      if (line === "") {
        dispatch();

        return;
      }

      if (line.startsWith(":")) return;

      if (line === ChatReasoning.DATA_FIELD) {
        dataLines.push("");

        return;
      }

      if (!line.startsWith(ChatReasoning.DATA_PREFIX)) return;

      const rest = line.slice(ChatReasoning.DATA_PREFIX.length);

      dataLines.push(rest.startsWith(" ") ? rest.slice(1) : rest);
    };

    const drainLines = (text: string, final: boolean): void => {
      buffer += text;

      let start = 0;

      while (start < buffer.length) {
        let end = start;

        while (end < buffer.length && buffer[end] !== "\n" && buffer[end] !== "\r") end++;

        if (end === buffer.length) break;

        if (buffer[end] === "\r" && end + 1 === buffer.length && !final) break;

        consumeLine(buffer.slice(start, end));

        start = buffer[end] === "\r" && buffer[end + 1] === "\n" ? end + 2 : end + 1;
      }

      buffer = buffer.slice(start);

      if (final && buffer !== "") {
        consumeLine(buffer);
        buffer = "";
      }
    };

    return body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          drainLines(decoder.decode(chunk, { stream: true }), false);
          controller.enqueue(chunk);
        },
        flush() {
          drainLines(decoder.decode(), true);
          dispatch();
        },
      }),
    );
  }

  private injectStreamReasoning<T extends TypedStreamPart>(
    stream: ReadableStream<T>,
    exchange: ReasoningExchange,
  ): ReadableStream<T> {
    let sawReasoning = false;

    return stream.pipeThrough(
      new TransformStream<T, T>({
        transform(part, controller) {
          if (part.type === "reasoning-start" || part.type === "reasoning-delta") sawReasoning = true;

          if (part.type === "finish" && !sawReasoning && exchange.inboundPresent) {
            controller.enqueue({
              type: "reasoning-start",
              id: ChatReasoning.STREAM_ID,
              providerMetadata: ChatReasoning.PROVENANCE,
            } as unknown as T);

            if (exchange.inbound !== "") {
              controller.enqueue({
                type: "reasoning-delta",
                id: ChatReasoning.STREAM_ID,
                delta: exchange.inbound,
              } as unknown as T);
            }

            controller.enqueue({
              type: "reasoning-end",
              id: ChatReasoning.STREAM_ID,
              providerMetadata: ChatReasoning.PROVENANCE,
            } as unknown as T);
          }

          controller.enqueue(part);
        },
      }),
    );
  }
}
