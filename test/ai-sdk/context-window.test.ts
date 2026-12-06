import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  AiSdkAdapter,
  AnthropicAdapter,
  type ModelSettings,
  OpenAiAdapter,
  OpenRouterAdapter,
  type Provider,
} from "../../src/ai-sdk/index.ts";

const requests: { path: string; headers: Record<string, string> }[] = [];

let server: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const path = new URL(request.url).pathname;

      requests.push({ path, headers: Object.fromEntries(request.headers.entries()) });

      if (path === "/anthropic/models/claude-large") {
        return Response.json({ id: "claude-large", max_input_tokens: 1_000_000, max_tokens: 128_000 });
      }

      if (path === "/anthropic/models/claude-silent") return Response.json({ id: "claude-silent" });

      if (path === "/openrouter/models") {
        return Response.json({
          data: [
            { id: "vendor/small", context_length: 128_000 },
            { id: "vendor/large", context_length: 400_000 },
            { id: "vendor/broken", context_length: "a lot" },
            null,
          ],
        });
      }

      if (path === "/empty/models") return Response.json({ models: [] });

      return Response.json({ error: { message: "not here" } }, { status: 404 });
    },
  });
});

afterAll(() => {
  server.stop(true);
});

function settings(provider: Provider, model: string, base: string): ModelSettings {
  return { provider, model, apiKey: "key-1", baseUrl: `http://127.0.0.1:${server.port}/${base}`, zdr: false };
}

function signal(): AbortSignal {
  return AbortSignal.timeout(5000);
}

describe("the context window a provider reports", () => {
  test("Anthropic's Models API gives it as the model's max_input_tokens", async () => {
    const adapter = new AnthropicAdapter();

    expect(await adapter.contextWindow(settings("anthropic", "claude-large", "anthropic/"), signal())).toBe(1_000_000);

    expect(requests.at(-1)).toMatchObject({
      path: "/anthropic/models/claude-large",
      headers: { "x-api-key": "key-1", "anthropic-version": "2023-06-01" },
    });
  });

  test("a model the Anthropic API gives no size for has none", async () => {
    const adapter = new AnthropicAdapter();

    expect(await adapter.contextWindow(settings("anthropic", "claude-silent", "anthropic"), signal())).toBeUndefined();
  });

  test("OpenRouter's model list gives it as the context_length of the model's entry", async () => {
    const adapter = new OpenRouterAdapter();

    expect(await adapter.contextWindow(settings("openrouter", "vendor/large", "openrouter"), signal())).toBe(400_000);
    expect(requests.at(-1)).toMatchObject({ path: "/openrouter/models", headers: { authorization: "Bearer key-1" } });
  });

  test("a model that OpenRouter's list does not hold, or holds without a whole number, has none", async () => {
    const adapter = new OpenRouterAdapter();

    expect(
      await adapter.contextWindow(settings("openrouter", "vendor/large:nitro", "openrouter"), signal()),
    ).toBeUndefined();

    expect(
      await adapter.contextWindow(settings("openrouter", "vendor/broken", "openrouter"), signal()),
    ).toBeUndefined();
  });

  test("a refused request throws with its status", async () => {
    await expect(
      new AnthropicAdapter().contextWindow(settings("anthropic", "claude-unknown", "anthropic"), signal()),
    ).rejects.toThrow("the request for the model claude-unknown was refused with status 404");

    await expect(
      new OpenRouterAdapter().contextWindow(settings("openrouter", "vendor/large", "nowhere"), signal()),
    ).rejects.toThrow("the request for the model list was refused with status 404");
  });

  test("an OpenRouter answer without a model list throws", async () => {
    await expect(
      new OpenRouterAdapter().contextWindow(settings("openrouter", "vendor/large", "empty"), signal()),
    ).rejects.toThrow("the model list has no data array");
  });

  test("an adapter whose API has no such number asks nothing", async () => {
    const before = requests.length;

    expect(await new OpenAiAdapter().contextWindow(settings("openai", "gpt-x", "openai"), signal())).toBeUndefined();
    expect(requests).toHaveLength(before);
  });

  test("a signal that is already aborted stops the request", async () => {
    await expect(
      new AnthropicAdapter().contextWindow(settings("anthropic", "claude-large", "anthropic"), AbortSignal.abort()),
    ).rejects.toThrow();
  });

  test("AiSdkAdapter.fromSettings exposes contextWindow via its underlying provider adapter", async () => {
    const client = AiSdkAdapter.fromSettings({
      ...settings("anthropic", "claude-large", "anthropic/"),
      maxOutputTokens: 1024,
    });

    expect(await client.contextWindow(signal())).toBe(1_000_000);
  });
});
