import type { z } from "zod";

export interface ObjectRequest<T> {
  model: string;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  maxTokens: number;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
}

export interface ObjectResult<T> {
  /** Null when the model declined (refusal) or produced nothing parseable. */
  object: T | null;
  stopReason: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
}

export interface TextProvider {
  readonly name: string;
  generateObject<T>(request: ObjectRequest<T>): Promise<ObjectResult<T>>;
}

export interface EmbedResult {
  vectors: number[][];
  inputTokens: number;
}

export interface EmbedProvider {
  readonly name: string;
  embed(model: string, texts: string[], dimensions: number): Promise<EmbedResult>;
}

/** Thrown when a task needs a provider whose credentials are not configured. */
export class AiNotConfiguredError extends Error {
  constructor(readonly provider: string) {
    super(`AI provider "${provider}" is not configured`);
    this.name = "AiNotConfiguredError";
  }
}
