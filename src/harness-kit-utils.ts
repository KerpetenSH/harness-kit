function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function cut(text: string, max: number): string {
  if (text.length <= max) return text;

  const end = max > 0 && isHighSurrogate(text.charCodeAt(max - 1)) ? max - 1 : max;

  return `${text.slice(0, end)}...`;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function errorText(error: unknown, max: number): string {
  return cut(errorMessage(error), max);
}

function briefValue(value: unknown): string {
  if (typeof value === "string") return value;

  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * A tool call input as one short line for a log: `key=value` pairs for an object, the value itself otherwise, cut
 * at `max` characters. It reads no meaning into the keys.
 */
export function briefInput(input: unknown, max: number): string {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return cut(briefValue(input), max);

  const pairs = Object.entries(input).map(([key, value]) => `${key}=${briefValue(value)}`);

  return cut(pairs.join(" "), max);
}

/** The size of a value as a model is sent it: the text itself, or its JSON. */
export function sentChars(value: unknown): number {
  if (typeof value === "string") return value.length;

  return JSON.stringify(value)?.length ?? 0;
}

function stripSuffix(name: string, suffix?: string): string {
  if (suffix !== undefined && name.length > suffix.length && name.endsWith(suffix)) {
    return name.slice(0, name.length - suffix.length);
  }

  return name;
}

function splitWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Converts a class name like `TextFile` or `SummaryHarness` (with optional suffix stripped) to `kebab-case`. */
export function kebabName(className: string, suffix?: string): string {
  const words = splitWords(stripSuffix(className, suffix));

  return words.length === 0 ? className.toLowerCase() : words.join("-");
}

/** Converts a class name like `ReadFileTool` (with optional suffix stripped) to `snake_case`. */
export function snakeName(className: string, suffix?: string): string {
  const words = splitWords(stripSuffix(className, suffix));

  return words.length === 0 ? className.toLowerCase() : words.join("_");
}

/** Whether `value` is a name a model can call a tool by: 1 to 64 letters, digits, `_` or `-`. */
export function isToolName(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}
