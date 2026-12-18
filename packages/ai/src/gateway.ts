import type { z } from "zod";
import { AnthropicProvider } from "./providers/anthropic";
import { LocalHashEmbedProvider, OpenAIEmbedProvider } from "./providers/embeddings";
import { AiNotConfiguredError, type EmbedProvider, type TextProvider } from "./providers/types";
import { costUsd, loadRouting, splitModelRef, type Routing, type TextTier } from "./routing";

/** One row of ai_usage (PRD §19.2). Every call is metered, failed ones included. */
export interface UsageRecord {
  userId: string | null;
  task: string;
  tier: string;
  model: string;
  promptVersion: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  costUsd: number;
  latencyMs: number;
  status: "ok" | "refusal" | "incomplete" | "error";
}

export type Meter = (record: UsageRecord) => Promise<void> | void;

export interface CallContext {
  userId: string | null;
}

export interface ObjectTask<T> {
  system: string;
  user: string;
  schema: z.ZodType<T>;
  promptVersion: string;
  maxTokens?: number;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
}

export class AiCallFailedError extends Error {
  constructor(
    readonly task: string,
    readonly reason: string,
  ) {
    super(`AI task ${task} failed: ${reason}`);
    this.name = "AiCallFailedError";
  }
}

const LOCAL_EMBED_MODEL = "local/hash-v1";

/**
 * The only door to model providers (ADR-002). Application code names a task; routing.yaml
 * decides the model. Fallback on error, refusal or truncation is automatic; every attempt
 * is metered. Provider SDKs are never imported outside this package.
 */
export class Gateway {
  constructor(
    private readonly options: {
      routing?: Routing;
      text: Partial<Record<string, TextProvider>>;
      embed: Partial<Record<string, EmbedProvider>>;
      meter?: Meter;
      /** "local" forces the development embedder regardless of routing. */
      embedOverride?: "local";
    },
  ) {}

  get routing(): Routing {
    return this.options.routing ?? loadRouting();
  }

  /** True when the task's primary or fallback provider has credentials. */
  canRun(task: string): boolean {
    const tier = this.tierFor(task);
    if (tier === "embed") return this.embedTarget().provider !== undefined;
    const t = this.routing.tiers[tier];
    return [t.primary, t.fallback].some((ref) => ref && this.options.text[splitModelRef(ref).provider]);
  }

  async generateObject<T>(taskName: string, task: ObjectTask<T>, ctx: CallContext): Promise<T> {
    const tier = this.tierFor(taskName);
    if (tier === "embed") throw new Error(`Task ${taskName} is an embedding task`);
    const { primary, fallback } = this.routing.tiers[tier as TextTier];
    const candidates = [primary, fallback].filter((x): x is string => Boolean(x));

    let lastReason = "no provider configured";
    let anyConfigured = false;
    for (const ref of candidates) {
      const { provider: providerName, model } = splitModelRef(ref);
      const provider = this.options.text[providerName];
      if (!provider) continue;
      anyConfigured = true;
      const started = Date.now();
      try {
        const result = await provider.generateObject({
          model,
          system: task.system,
          user: task.user,
          schema: task.schema,
          maxTokens: task.maxTokens ?? 16000,
          effort: task.effort,
        });
        const status = result.object !== null ? "ok" : result.stopReason === "refusal" ? "refusal" : "incomplete";
        await this.meter({
          userId: ctx.userId,
          task: taskName,
          tier,
          model: ref,
          promptVersion: task.promptVersion,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          cachedInputTokens: result.cachedInputTokens,
          costUsd: costUsd(this.routing, ref, result),
          latencyMs: Date.now() - started,
          status,
        });
        if (result.object !== null) return result.object;
        lastReason = `${ref} stopped with ${result.stopReason ?? "no output"}`;
      } catch (error) {
        await this.meter({
          userId: ctx.userId,
          task: taskName,
          tier,
          model: ref,
          promptVersion: task.promptVersion,
          inputTokens: 0,
          outputTokens: 0,
          cachedInputTokens: 0,
          costUsd: 0,
          latencyMs: Date.now() - started,
          status: "error",
        });
        lastReason = `${ref}: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    if (!anyConfigured) throw new AiNotConfiguredError(candidates.map((c) => splitModelRef(c).provider).join(", "));
    throw new AiCallFailedError(taskName, lastReason);
  }

  /** Embeds texts in batches. Returns one vector per text, in order. */
  async embed(taskName: string, texts: string[], ctx: CallContext): Promise<{ vectors: number[][]; model: string }> {
    if (this.tierFor(taskName) !== "embed") throw new Error(`Task ${taskName} is not an embedding task`);
    const { provider, model, ref, dimensions } = this.embedTarget();
    if (!provider) throw new AiNotConfiguredError(splitModelRef(ref).provider);

    const vectors: number[][] = [];
    const batchSize = 96;
    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const started = Date.now();
      const result = await provider.embed(model, batch, dimensions);
      if (result.vectors.length !== batch.length || result.vectors.some((v) => v.length !== dimensions)) {
        throw new AiCallFailedError(taskName, `${ref} returned vectors of the wrong shape`);
      }
      vectors.push(...result.vectors);
      await this.meter({
        userId: ctx.userId,
        task: taskName,
        tier: "embed",
        model: ref,
        promptVersion: null,
        inputTokens: result.inputTokens,
        outputTokens: 0,
        cachedInputTokens: 0,
        costUsd: costUsd(this.routing, ref, { inputTokens: result.inputTokens, outputTokens: 0 }),
        latencyMs: Date.now() - started,
        status: "ok",
      });
    }
    return { vectors, model: ref };
  }

  private embedTarget() {
    const { primary, dimensions } = this.routing.tiers.embed;
    const ref = this.options.embedOverride === "local" ? LOCAL_EMBED_MODEL : primary;
    const { provider, model } = splitModelRef(ref);
    return { provider: this.options.embed[provider], model, ref, dimensions };
  }

  private tierFor(task: string) {
    const tier = this.routing.tasks[task];
    if (!tier) throw new Error(`Unknown AI task "${task}": add it to packages/ai/routing.yaml`);
    return tier;
  }

  private async meter(record: UsageRecord) {
    try {
      await this.options.meter?.(record);
    } catch (error) {
      // Metering must never break the learner's request; surface it in logs instead.
      console.error("ai_usage metering failed", error instanceof Error ? error.message : error);
    }
  }
}

/**
 * Builds the gateway from environment variables (server-side only):
 * - ANTHROPIC_API_KEY enables Claude for text tasks.
 * - OPENAI_API_KEY enables hosted embeddings.
 * - AI_EMBED_PROVIDER=local switches embeddings to the development embedder.
 */
export function createGatewayFromEnv(meter?: Meter, env: NodeJS.ProcessEnv = process.env): Gateway {
  const text: Record<string, TextProvider> = {};
  const embed: Record<string, EmbedProvider> = { local: new LocalHashEmbedProvider() };
  if (env.ANTHROPIC_API_KEY) text.anthropic = new AnthropicProvider();
  if (env.OPENAI_API_KEY) embed.openai = new OpenAIEmbedProvider();
  return new Gateway({ text, embed, meter, embedOverride: env.AI_EMBED_PROVIDER === "local" ? "local" : undefined });
}
