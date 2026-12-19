import type { z } from "zod";

/** Provider-neutral conversation message. `system` is a mid-conversation operator instruction. */
export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface ObjectRequest<T> {
  /** The routing task name, so providers (and the development provider) can log or dispatch on it. */
  task: string;
  model: string;
  system: string;
  /** Mark the system prompt as a cacheable prefix (PRD §18.3, stable prefix). */
  cacheSystem?: boolean;
  messages: ChatMessage[];
  schema: z.ZodType<T>;
  maxTokens: number;
  effort?: Effort;
}

export interface ObjectResult<T> {
  /** Null when the model declined (refusal) or produced nothing parseable. */
  object: T | null;
  stopReason: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  /** The model that produced the output, when a server-side fallback replaced the requested one. */
  servedBy?: string;
}

export interface StreamHandlers {
  /** Raw output text as it arrives (for a structured task: JSON fragments). */
  onDelta: (text: string) => void;
  signal?: AbortSignal;
}

export interface TextProvider {
  readonly name: string;
  /** Optional: whether this provider can run the task at all (the development provider can't run every task). */
  supports?(task: string): boolean;
  generateObject<T>(request: ObjectRequest<T>): Promise<ObjectResult<T>>;
  /** Streams the raw output text through `onDelta`, then resolves with the parsed object. */
  streamObject?<T>(request: ObjectRequest<T>, handlers: StreamHandlers): Promise<ObjectResult<T>>;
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

/** Thrown when a streamed request was cancelled by the caller (the learner pressed Stop). */
export class AiAbortedError extends Error {
  constructor(readonly partial: { inputTokens: number; outputTokens: number }) {
    super("AI request was cancelled");
    this.name = "AiAbortedError";
  }
}
