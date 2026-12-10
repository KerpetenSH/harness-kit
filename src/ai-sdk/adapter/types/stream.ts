import type { LanguageModelMiddleware } from "ai";

export type WrapGenerate = NonNullable<LanguageModelMiddleware["wrapGenerate"]>;

export type GenerateResult = Awaited<ReturnType<WrapGenerate>>;

export type StreamResult = Awaited<ReturnType<Parameters<WrapGenerate>[0]["doStream"]>>;

export type StreamPart = StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never;

export type GeneratedContent = GenerateResult["content"][number];

export type CallParams = Parameters<WrapGenerate>[0]["params"];

export type TextSlot = Extract<GeneratedContent, { type: "text" | "reasoning" }>;

export type FinishPart = Extract<StreamPart, { type: "finish" }>;

export type EndPart = Extract<StreamPart, { type: "text-end" | "reasoning-end" }>;
