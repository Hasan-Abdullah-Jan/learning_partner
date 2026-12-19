import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import {
  AiAbortedError,
  type ChatMessage,
  type ObjectRequest,
  type ObjectResult,
  type StreamHandlers,
  type TextProvider,
} from "./types";

/**
 * Server-side refusal fallback: when the requested model declines for policy reasons, the
 * API re-runs the request on the server-defined fallback model inside the same call (and,
 * when streaming, on the same stream). The Gateway's own primary → fallback chain still
 * covers errors, timeouts and unparseable output.
 */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

type BetaParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Usage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

/**
 * Claude via the official SDK. Structured output is constrained by the Zod schema and
 * validated again here before it reaches application code.
 */
export class AnthropicProvider implements TextProvider {
  readonly name = "anthropic";

  constructor(private readonly client: Pick<Anthropic, "beta"> = new Anthropic()) {}

  async generateObject<T>(request: ObjectRequest<T>): Promise<ObjectResult<T>> {
    const response = await this.client.beta.messages.parse(this.params(request));
    const object =
      response.stop_reason === "end_turn"
        ? ((response.parsed_output as T | null) ?? parseText(request.schema, textOf(response.content)))
        : null;
    return { object, stopReason: response.stop_reason, servedBy: response.model, ...tokens(response.usage) };
  }

  async streamObject<T>(request: ObjectRequest<T>, handlers: StreamHandlers): Promise<ObjectResult<T>> {
    let usage: Usage = {};
    let streamedChars = 0;
    try {
      const stream = this.client.beta.messages.stream(this.params(request), { signal: handlers.signal });
      for await (const event of stream) {
        if (event.type === "message_start") usage = event.message.usage;
        else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          streamedChars += event.delta.text.length;
          handlers.onDelta(event.delta.text);
        }
      }
      const message = await stream.finalMessage();
      // After a mid-stream server-side fallback the text continues across blocks, so the
      // object is parsed from all text blocks rather than trusted from one.
      const object = message.stop_reason === "end_turn" ? parseText(request.schema, textOf(message.content)) : null;
      return { object, stopReason: message.stop_reason, servedBy: message.model, ...tokens(message.usage) };
    } catch (error) {
      if (handlers.signal?.aborted || error instanceof Anthropic.APIUserAbortError) {
        const used = tokens(usage);
        throw new AiAbortedError({ inputTokens: used.inputTokens, outputTokens: Math.ceil(streamedChars / 4) });
      }
      throw error;
    }
  }

  private params<T>(request: ObjectRequest<T>): BetaParams {
    return {
      model: request.model,
      max_tokens: request.maxTokens,
      system: request.cacheSystem
        ? [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }]
        : request.system,
      messages: request.messages.map(toParam),
      output_config: {
        format: betaZodOutputFormat(request.schema as z.ZodType),
        ...(request.effort ? { effort: request.effort } : {}),
      },
      betas: [FALLBACK_BETA],
      fallbacks: "default",
    };
  }
}

function toParam(message: ChatMessage): BetaParams["messages"][number] {
  return { role: message.role, content: message.content };
}

function textOf(content: ReadonlyArray<{ type: string }>): string {
  return content
    .filter((b): b is { type: "text"; text: string } => b.type === "text")
    .map((b) => b.text)
    .join("");
}

function parseText<T>(schema: z.ZodType<T>, text: string): T | null {
  if (!text) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function tokens(usage: Usage | undefined) {
  const u = usage ?? {};
  return {
    inputTokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
    outputTokens: u.output_tokens ?? 0,
    cachedInputTokens: u.cache_read_input_tokens ?? 0,
  };
}
