import { AiAbortedError, type ObjectRequest, type ObjectResult, type StreamHandlers, type TextProvider } from "./types";

/** Produces a task's output from its request, with no model. Must return schema-valid output. */
export type LocalTaskHandler = (request: ObjectRequest<unknown>) => unknown;

/**
 * DEVELOPMENT AND TESTS ONLY (AI_TEXT_PROVIDER=local). Runs registered task handlers that
 * answer deterministically from the request itself, so the companion pipeline, streaming UI,
 * persistence and evals can run end to end without a key. It says nothing about model
 * quality; never enable it in production.
 */
export class LocalTextProvider implements TextProvider {
  readonly name = "local";

  constructor(
    private readonly handlers: Record<string, LocalTaskHandler>,
    private readonly chunkDelayMs = 8,
  ) {}

  supports(task: string): boolean {
    return task in this.handlers;
  }

  async generateObject<T>(request: ObjectRequest<T>): Promise<ObjectResult<T>> {
    const object = this.run(request);
    const out = JSON.stringify(object);
    return {
      object,
      stopReason: "end_turn",
      inputTokens: estimate(request),
      outputTokens: Math.ceil(out.length / 4),
      cachedInputTokens: 0,
    };
  }

  async streamObject<T>(request: ObjectRequest<T>, handlers: StreamHandlers): Promise<ObjectResult<T>> {
    const object = this.run(request);
    const out = JSON.stringify(object);
    for (let i = 0; i < out.length; i += 24) {
      if (handlers.signal?.aborted) {
        throw new AiAbortedError({ inputTokens: estimate(request), outputTokens: Math.ceil(i / 4) });
      }
      handlers.onDelta(out.slice(i, i + 24));
      if (this.chunkDelayMs) await new Promise((r) => setTimeout(r, this.chunkDelayMs));
    }
    return {
      object,
      stopReason: "end_turn",
      inputTokens: estimate(request),
      outputTokens: Math.ceil(out.length / 4),
      cachedInputTokens: 0,
    };
  }

  private run<T>(request: ObjectRequest<T>): T {
    const handler = this.handlers[request.task];
    if (!handler) throw new Error(`The development text provider has no handler for ${request.task}`);
    return request.schema.parse(handler(request as ObjectRequest<unknown>));
  }
}

function estimate(request: ObjectRequest<unknown>): number {
  return Math.ceil((request.system.length + request.messages.reduce((n, m) => n + m.content.length, 0)) / 4);
}
