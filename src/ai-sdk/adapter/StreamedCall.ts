import { writeText } from "./adapter-utils.ts";
import type {
  EndPart,
  FinishPart,
  GeneratedContent,
  GenerateResult,
  StreamPart,
  StreamResult,
  TextSlot,
} from "./types/stream.ts";

/**
 * Reads one streamed model call into the result of a non-streaming call and hands every piece of text on to the
 * call's listener as it arrives. An error part throws, and so does a stream without a finish part.
 */
export class StreamedCall {
  private readonly content: GeneratedContent[] = [];
  private readonly open = new Map<string, TextSlot>();
  private warnings: GenerateResult["warnings"] = [];
  private finish: FinishPart | undefined;
  private metadata: GenerateResult["response"] = {};

  public async read(result: StreamResult): Promise<GenerateResult> {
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

    const { finish } = this;

    if (finish === undefined) throw new Error("the response stream ended without a finish part");

    return {
      content: this.content,
      finishReason: finish.finishReason,
      usage: finish.usage,
      ...(finish.providerMetadata === undefined ? {} : { providerMetadata: finish.providerMetadata }),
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
      case "raw":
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

      case "error":
        throw part.error instanceof Error ? part.error : new Error("the response stream failed", { cause: part.error });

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
