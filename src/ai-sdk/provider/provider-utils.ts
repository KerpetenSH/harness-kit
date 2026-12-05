/**
 * Whether an OpenAI model caches its prompt at breakpoints, as GPT-5.6 and later models do: such a model takes a
 * `prompt_cache_breakpoint` on a message and routes its requests to the cache without a `prompt_cache_key`. The name
 * is read as the AI SDK reads it, `gpt-<major>[.<minor>][-<variant>]`; any other name, such as an o-series model or a
 * fine-tune, counts as an earlier model.
 */
export function cachesAtBreakpoints(model: string): boolean {
  const match = /^gpt-(\d+)(?:\.(\d+))?(?:-.+)?$/.exec(model);

  if (match === null) return false;

  const major = Number(match[1]);
  const minor = Number(match[2] ?? "0");

  return major > 5 || (major === 5 && minor >= 6);
}

/**
 * Asks a provider's API about its models and returns the JSON body of the answer. An answer with another status than
 * a 2xx one throws, with the status in the message; `what` names the request in it.
 */
export async function modelFacts(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  what: string,
): Promise<unknown> {
  const response = await fetch(url, { headers, signal });

  if (!response.ok) throw new Error(`${what} was refused with status ${response.status}`);

  return await response.json();
}

/** A token count as an API gives it: a positive whole number, and `undefined` for anything else. */
export function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}
