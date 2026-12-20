import { AsyncLocalStorage } from "node:async_hooks";
import { type LanguageModel, type LanguageModelMiddleware, wrapLanguageModel } from "ai";
import type {
  ChatRequestBody,
  ChatRequestMessage,
  ChatResponseBody,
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
  private static readonly EVENT_STREAM = "text/event-stream";
  private static readonly DATA_PREFIX = "data:";

  private readonly context = new AsyncLocalStorage<ReasoningExchange>();

  public readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const active = this.context.getStore();
    const requestInit = active === undefined ? init : this.withOutboundReasoning(init, active.outbound);
    const response = await globalThis.fetch(input, requestInit);

    if (active === undefined || !response.ok || response.body === null || !this.isEventStream(response)) {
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
        const exchange: ReasoningExchange = { outbound: this.outboundReasoning(params.prompt), inbound: "" };
        const result = await this.context.run(exchange, doGenerate);

        if (result.content.some((part) => part.type === "reasoning")) return result;

        const reasoning = this.responseReasoning(result.response?.body);

        if (reasoning === undefined) return result;

        return { ...result, content: [{ type: "reasoning", text: reasoning }, ...result.content] };
      },
      wrapStream: async ({ doStream, params }) => {
        const exchange: ReasoningExchange = { outbound: this.outboundReasoning(params.prompt), inbound: "" };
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

      let reasoning = "";

      for (const part of message.content) {
        if (part.type === "reasoning") reasoning += part.text;
      }

      if (reasoning !== "") map.set(assistantIndex, reasoning);

      assistantIndex++;
    }

    return map;
  }

  private withOutboundReasoning(
    init: RequestInit | undefined,
    outbound: ReadonlyMap<number, string>,
  ): RequestInit | undefined {
    if (outbound.size === 0 || typeof init?.body !== "string") return init;

    let parsed: ChatRequestBody;

    try {
      parsed = JSON.parse(init.body) as ChatRequestBody;
    } catch {
      return init;
    }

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

    return typeof reasoning === "string" && reasoning !== "" ? reasoning : undefined;
  }

  private isEventStream(response: Response): boolean {
    return response.headers.get("content-type")?.toLowerCase().includes(ChatReasoning.EVENT_STREAM) ?? false;
  }

  private tapEventStream(body: ReadableStream<Uint8Array>, exchange: ReasoningExchange): ReadableStream<Uint8Array> {
    const decoder = new TextDecoder();
    let buffer = "";

    const consumeLine = (raw: string): void => {
      const line = raw.trim();

      if (!line.startsWith(ChatReasoning.DATA_PREFIX)) return;

      const payload = line.slice(ChatReasoning.DATA_PREFIX.length).trim();

      if (payload === "" || payload === "[DONE]") return;

      try {
        const chunk = JSON.parse(payload) as ChatResponseBody;
        const delta = chunk.choices?.[0]?.delta?.reasoning_content;

        if (typeof delta === "string" && delta !== "") exchange.inbound += delta;
      } catch {
        return;
      }
    };

    const drainLines = (text: string): void => {
      buffer += text;

      const lines = buffer.split(/\r?\n/);

      buffer = lines.pop() ?? "";

      for (const line of lines) consumeLine(line);
    };

    return body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          drainLines(decoder.decode(chunk, { stream: true }));
          controller.enqueue(chunk);
        },
        flush() {
          drainLines(decoder.decode());

          if (buffer !== "") consumeLine(buffer);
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

          if (part.type === "finish" && !sawReasoning && exchange.inbound !== "") {
            controller.enqueue({ type: "reasoning-start", id: ChatReasoning.STREAM_ID } as unknown as T);

            controller.enqueue({
              type: "reasoning-delta",
              id: ChatReasoning.STREAM_ID,
              delta: exchange.inbound,
            } as unknown as T);

            controller.enqueue({ type: "reasoning-end", id: ChatReasoning.STREAM_ID } as unknown as T);
          }

          controller.enqueue(part);
        },
      }),
    );
  }
}
