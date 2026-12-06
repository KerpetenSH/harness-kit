import { APICallError, RetryError } from "ai";

const OVERFLOW_STATUS = 413;

const OVERFLOW_TEXTS: readonly RegExp[] = [
  /prompt is too long/i,
  /context[_ ]length[_ ]exceeded/i,
  /maximum context length/i,
  /exceeds? (the )?(available )?context (size|window|length|limit)/i,
  /context window (of|for) (this|the) model/i,
  /input is too long/i,
  /input token count.*exceeds/i,
  /request[_ ]too[_ ]large/i,
  /reduce the length of the messages/i,
  /tokens?[_ ]limit[_ ](exceeded|reached)/i,
  /too many (input )?tokens/i,
  /exceeded.*token limit/i,
];

function overflowText(error: Error): string {
  return APICallError.isInstance(error) ? `${error.message} ${error.responseBody ?? ""}` : error.message;
}

/**
 * Whether a provider refused a request because it is too long for the model's context window: the status 413, or one
 * of the texts the providers use for it, in the error, in the last error of a retried call or in a cause. Such a
 * request can be sent again shorter, which no other error allows.
 */
export function isContextOverflow(error: unknown): boolean {
  const seen = new Set<unknown>();

  for (let link: unknown = error; link instanceof Error && !seen.has(link); ) {
    seen.add(link);

    if (APICallError.isInstance(link) && link.statusCode === OVERFLOW_STATUS) return true;

    const text = overflowText(link);

    if (OVERFLOW_TEXTS.some((pattern) => pattern.test(text))) return true;

    link = RetryError.isInstance(link) ? link.lastError : link.cause;
  }

  return false;
}
