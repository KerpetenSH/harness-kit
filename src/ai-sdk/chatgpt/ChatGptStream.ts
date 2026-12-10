import { APICallError } from "ai";
import { writeText } from "../adapter/adapter-utils.ts";
import type {
  EndPart,
  FinishPart,
  GeneratedContent,
  GenerateResult,
  StreamPart,
  StreamResult,
  TextSlot,
} from "../adapter/types/stream.ts";
import { ChatGptError } from "./ChatGptError.ts";
import type { IncompleteEvent } from "./types/chatgpt.ts";

/**
 * Reads one streamed Responses API answer into the result of a non-streaming call. The answer counts only when
 * the stream carried `response.completed`; an error event, `response.incomplete` or a stream that ends without
 * `response.completed` throws.
 */
export class ChatGptStream {
  private static readonly COMPLETED = "response.completed";

  private static readonly INCOMPLETE = "response.incomplete";

  private static readonly RETRYABLE_CODES: ReadonlySet<string> = new Set([
    "server_is_overloaded",
    "server_error",
    "service_unavailable",
    "rate_limit_exceeded",
    "too_many_requests",
    "internal_error",
  ]);

  private readonly content: GeneratedContent[] = [];
  private readonly open = new Map<string, TextSlot>();
  private warnings: GenerateResult["warnings"] = [];
  private finish: FinishPart | undefined;
  private metadata: GenerateResult["response"] = {};
  private terminal = false;
  private incomplete: string | undefined;

  public static async collect(result: StreamResult): Promise<GenerateResult> {
    return new ChatGptStream().read(result);
  }

  private static rawType(value: unknown): string | undefined {
    if (typeof value !== "object" || value === null) return undefined;

    const type = (value as Record<string, unknown>).type;

    return typeof type === "string" ? type : undefined;
  }

  private static incompleteReason(value: unknown): string {
    const response = (value as IncompleteEvent).response;
    const reason = response?.incomplete_details?.reason;

    return typeof reason === "string" ? reason.replace(/[^A-Za-z0-9_.-]/gu, "?").slice(0, 64) : "no reason given";
  }

  private static errorCode(
    record: Record<string, unknown>,
    nested: Record<string, unknown> | undefined,
  ): string | undefined {
    if (typeof nested?.code === "string") return nested.code;

    return typeof record.code === "string" ? record.code : undefined;
  }

  private static errorDetail(value: unknown): string | undefined {
    if (typeof value !== "object" || value === null) return undefined;

    const record = value as Record<string, unknown>;
    const nested = ChatGptStream.nestedError(record);
    const code = ChatGptStream.errorCode(record, nested);

    const message =
      typeof nested?.message === "string"
        ? nested.message
        : typeof record.message === "string"
          ? record.message
          : undefined;

    const parts = [code, message].filter((part): part is string => part !== undefined && part !== "");

    return parts.length > 0 ? parts.join(": ").slice(0, 300) : undefined;
  }

  private static nestedError(record: Record<string, unknown>): Record<string, unknown> | undefined {
    if (typeof record.error === "object" && record.error !== null) return record.error as Record<string, unknown>;

    if (typeof record.response === "object" && record.response !== null) {
      const response = record.response as Record<string, unknown>;

      if (typeof response.error === "object" && response.error !== null)
        return response.error as Record<string, unknown>;
    }

    return undefined;
  }

  private static retryableStatus(error: unknown): number | undefined {
    if (typeof error !== "object" || error === null) return undefined;

    const record = error as Record<string, unknown>;
    const nested = ChatGptStream.nestedError(record);
    const code = ChatGptStream.errorCode(record, nested);

    if (code === "insufficient_quota" || record.isRetryable === false) return undefined;

    const status = typeof record.statusCode === "number" ? record.statusCode : undefined;

    if (record.isRetryable === true) return status ?? 503;

    if (
      status !== undefined &&
      (status === 408 || status === 409 || status === 429 || (status >= 500 && status <= 599))
    ) {
      return status;
    }

    if (code !== undefined && ChatGptStream.RETRYABLE_CODES.has(code)) {
      return code === "rate_limit_exceeded" || code === "too_many_requests" ? 429 : 503;
    }

    return undefined;
  }

  private static asError(error: unknown): Error {
    if (error instanceof Error) return error;

    const detail = ChatGptStream.errorDetail(error);
    const kind = ChatGptStream.rawType(error) ?? "unknown event";

    const message =
      detail === undefined
        ? `the ChatGPT response stream failed (${kind})`
        : `the ChatGPT response stream failed (${kind}): ${detail}`;

    const statusCode = ChatGptStream.retryableStatus(error);

    if (statusCode === undefined) return new Error(message);

    return new APICallError({
      message,
      url: "",
      requestBodyValues: undefined,
      statusCode,
      isRetryable: true,
      data: error,
    });
  }

  private async read(result: StreamResult): Promise<GenerateResult> {
    const reader = result.stream.getReader();

    try {
      while (true) {
        const { done, value } = await reader.read();

        if (done) break;

        this.take(value);
      }
    } catch (error) {
      await reader.cancel(error);

      throw error;
    } finally {
      reader.releaseLock();
    }

    if (this.incomplete !== undefined) throw new Error(`the ChatGPT response is incomplete (${this.incomplete})`);

    if (!this.terminal || this.finish === undefined) {
      throw new Error("the ChatGPT response stream ended before response.completed");
    }

    return {
      content: this.content,
      finishReason: this.finish.finishReason,
      usage: this.finish.usage,
      ...(this.finish.providerMetadata === undefined ? {} : { providerMetadata: this.finish.providerMetadata }),
      ...(result.request === undefined ? {} : { request: result.request }),
      response: { ...this.metadata, ...result.response },
      warnings: this.warnings,
    };
  }

  private take(part: StreamPart): void {
    switch (part.type) {
      case "text-start":
      case "reasoning-start": {
        const slot = {
          type: part.type === "text-start" ? ("text" as const) : ("reasoning" as const),
          text: "",
          ...(part.providerMetadata === undefined ? {} : { providerMetadata: part.providerMetadata }),
        };

        this.content.push(slot);
        this.open.set(`${slot.type}:${part.id}`, slot);
        break;
      }

      case "text-delta":
      case "reasoning-delta": {
        const slot = this.open.get(`${part.type === "text-delta" ? "text" : "reasoning"}:${part.id}`);

        if (slot !== undefined) slot.text += part.delta;

        if (part.type === "text-delta") writeText(part.delta);

        break;
      }

      case "text-end":
      case "reasoning-end":
        this.end(part);
        break;

      case "tool-input-start":
      case "tool-input-delta":
      case "tool-input-end":
      case "ping":
        break;

      case "stream-start":
        this.warnings = part.warnings;
        break;

      case "response-metadata": {
        const { type: _type, ...metadata } = part;

        this.metadata = metadata;
        break;
      }

      case "finish":
        this.finish = part;
        break;

      case "raw": {
        const type = ChatGptStream.rawType(part.rawValue);

        if (type === ChatGptStream.COMPLETED) this.terminal = true;
        if (type === ChatGptStream.INCOMPLETE) this.incomplete = ChatGptStream.incompleteReason(part.rawValue);

        break;
      }

      case "error":
        throw ChatGptError.from(part.error) ?? ChatGptStream.asError(part.error);

      default:
        this.content.push(part);
    }
  }

  private end(part: EndPart): void {
    const key = `${part.type === "text-end" ? "text" : "reasoning"}:${part.id}`;
    const slot = this.open.get(key);

    this.open.delete(key);

    if (slot === undefined || part.providerMetadata === undefined) return;

    slot.providerMetadata = { ...slot.providerMetadata, ...part.providerMetadata };
  }
}
