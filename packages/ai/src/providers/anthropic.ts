import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { ObjectRequest, ObjectResult, TextProvider } from "./types";

/**
 * Claude via the official SDK. Structured output uses messages.parse with a Zod schema,
 * so responses are validated before they reach application code.
 */
export class AnthropicProvider implements TextProvider {
  readonly name = "anthropic";

  constructor(private readonly client: Pick<Anthropic, "messages"> = new Anthropic()) {}

  async generateObject<T>(request: ObjectRequest<T>): Promise<ObjectResult<T>> {
    const response = await this.client.messages.parse({
      model: request.model,
      max_tokens: request.maxTokens,
      system: request.system,
      messages: [{ role: "user", content: request.user }],
      output_config: {
        format: zodOutputFormat(request.schema),
        ...(request.effort ? { effort: request.effort } : {}),
      },
    });

    const usage = response.usage;
    return {
      // A refusal or a truncated response has no trustworthy object.
      object: response.stop_reason === "end_turn" ? ((response.parsed_output as T | null) ?? null) : null,
      stopReason: response.stop_reason,
      inputTokens: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
      outputTokens: usage.output_tokens ?? 0,
      cachedInputTokens: usage.cache_read_input_tokens ?? 0,
    };
  }
}
