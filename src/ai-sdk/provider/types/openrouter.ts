import type { LanguageModelMiddleware } from "ai";

/** The messages of one model call as a language model middleware sees them. */
export type CallPrompt = Parameters<NonNullable<LanguageModelMiddleware["transformParams"]>>[0]["params"]["prompt"];

/** One message of a model call as a language model middleware sees it. */
export type CallMessage = CallPrompt[number];
