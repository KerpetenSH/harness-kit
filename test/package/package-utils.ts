import type { MockLanguageModelV4 } from "ai/test";

/** One answer of a scripted model: its content, ending with tool calls when it has one and with a stop otherwise. */
export function scriptedAnswer(
  content: Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>["content"],
): Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>> {
  return {
    content,
    finishReason: {
      unified: content.some((part) => part.type === "tool-call") ? "tool-calls" : "stop",
      raw: undefined,
    },
    usage: {
      inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 1, text: undefined, reasoning: undefined },
    },
    warnings: [],
  };
}
