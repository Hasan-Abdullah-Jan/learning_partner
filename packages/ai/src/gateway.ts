import type { z } from "zod";
import { AnthropicProvider } from "./providers/anthropic";
import { LocalHashEmbedProvider, OpenAIEmbedProvider } from "./providers/embeddings";
import { LocalTextProvider, type LocalTaskHandler } from "./providers/local-text";
import {
  AiAbortedError,
  AiNotConfiguredError,
  type ChatMessage,
  type Effort,
  type EmbedProvider,
  type ObjectRequest,
  type ObjectResult,
  type TextProvider,
} from "./providers/types";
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
  status: "ok" | "refusal" | "incomplete" | "error" | "cancelled";
}

export type Meter = (record: UsageRecord) => Promise<void> | void;

/** Today's spend for a learner in USD (FR-OPS-02). */
export type SpendLookup = (userId: string) => Promise<number>;

export interface CallContext {
  userId: string | null;
}

export interface ObjectTask<T> {
  system: string;
  /** A single user message. Use `messages` for a conversation. */
  user?: string;
  messages?: ChatMessage[];
  /** Mark the system prompt as a stable, cacheable prefix. */
  cacheSystem?: boolean;
  schema: z.ZodType<T>;
  promptVersion: string;
  maxTokens?: number;
  /** Overrides the task's effort from routing.yaml. */
  effort?: Effort;
}

export interface StreamOptions {
  onDelta: (text: string) => void;
  /** Called when output already streamed is discarded because another model takes over. */
  onRestart?: () => void;
  signal?: AbortSignal;
}

export interface CallOutcome<T> {
  object: T;
  /** provider/model that produced the object. */
  model: string;
  tier: TextTier;
  /** True when the learner's daily budget moved the task to a cheaper tier. */
  degraded: boolean;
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

/** FR-OPS-02: the learner's daily AI budget is used up. Shown as a friendly limit message. */
export class BudgetExceededError extends Error {
  constructor(
    readonly spentUsd: number,
    readonly budgetUsd: number,
  ) {
    super("Daily AI budget reached");
    this.name = "BudgetExceededError";
  }
}

const LOCAL_EMBED_MODEL = "local/hash-v1";
const LOCAL_TEXT_MODEL = "local/dev-v1";
const SPEND_CACHE_MS = 20_000;

/**
 * The only door to model providers (ADR-002). Application code names a task; routing.yaml
 * decides the tier, model, effort and fallback. Fallback on error, refusal or unparseable
 * output is automatic; every attempt is metered; per-learner daily budgets are enforced.
 * Provider SDKs are never imported outside this package.
 */
export class Gateway {
  private readonly spendCache = new Map<string, { usd: number; at: number }>();

  constructor(
    private readonly options: {
      routing?: Routing;
      text: Partial<Record<string, TextProvider>>;
      embed: Partial<Record<string, EmbedProvider>>;
      meter?: Meter;
      spend?: SpendLookup;
      /** "local" forces the development embedder regardless of routing. */
      embedOverride?: "local";
      /** "local" forces the development text provider regardless of routing. */
      textOverride?: "local";
    },
  ) {}

  get routing(): Routing {
    return this.options.routing ?? loadRouting();
  }

  /** True when the task's primary or fallback provider has credentials (and, locally, a handler). */
  canRun(task: string): boolean {
    const { tier } = this.taskConfig(task);
    if (tier === "embed") return this.embedTarget().provider !== undefined;
    return this.candidates(task, tier).length > 0;
  }

  async generateObject<T>(taskName: string, task: ObjectTask<T>, ctx: CallContext): Promise<T> {
    return (await this.run(taskName, task, ctx)).object;
  }

  /** Like generateObject, with the model and tier that answered. */
  async generateObjectWithMeta<T>(taskName: string, task: ObjectTask<T>, ctx: CallContext): Promise<CallOutcome<T>> {
    return this.run(taskName, task, ctx);
  }

  /**
   * Streams the raw output (JSON for a structured task) through `onDelta` and resolves with
   * the validated object. If a model fails after streaming part of its output, `onRestart`
   * is called before the fallback model starts again from the beginning.
   */
  async streamObject<T>(
    taskName: string,
    task: ObjectTask<T>,
    ctx: CallContext,
    stream: StreamOptions,
  ): Promise<CallOutcome<T>> {
    return this.run(taskName, task, ctx, stream);
  }

  /** Spend, budget and state for the learner's current UTC day. */
  async budgetStatus(
    userId: string,
  ): Promise<{ spentUsd: number; budgetUsd: number | null; degraded: boolean; exhausted: boolean }> {
    const budget = this.routing.budgets;
    if (!budget || !this.options.spend) return { spentUsd: 0, budgetUsd: null, degraded: false, exhausted: false };
    const cached = this.spendCache.get(userId);
    let spentUsd: number;
    if (cached && Date.now() - cached.at < SPEND_CACHE_MS) spentUsd = cached.usd;
    else {
      spentUsd = await this.options.spend(userId);
      this.spendCache.set(userId, { usd: spentUsd, at: Date.now() });
    }
    return {
      spentUsd,
      budgetUsd: budget.dailyUsdPerUser,
      degraded: spentUsd >= budget.dailyUsdPerUser * budget.degradeAtFraction,
      exhausted: spentUsd >= budget.dailyUsdPerUser,
    };
  }

  /** Embeds texts in batches. Returns one vector per text, in order. */
  async embed(taskName: string, texts: string[], ctx: CallContext): Promise<{ vectors: number[][]; model: string }> {
    if (this.taskConfig(taskName).tier !== "embed") throw new Error(`Task ${taskName} is not an embedding task`);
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

  private async run<T>(
    taskName: string,
    task: ObjectTask<T>,
    ctx: CallContext,
    stream?: StreamOptions,
  ): Promise<CallOutcome<T>> {
    const config = this.taskConfig(taskName);
    if (config.tier === "embed") throw new Error(`Task ${taskName} is an embedding task`);

    let tier: TextTier = config.tier;
    let degraded = false;
    if (ctx.userId) {
      const status = await this.budgetStatus(ctx.userId);
      if (status.exhausted) throw new BudgetExceededError(status.spentUsd, status.budgetUsd ?? 0);
      const lower = this.routing.budgets?.degradeTo[tier];
      if (status.degraded && lower) {
        tier = lower;
        degraded = true;
      }
    }

    const candidates = this.candidates(taskName, tier);
    if (candidates.length === 0) {
      const { primary, fallback } = this.routing.tiers[tier];
      const wanted = this.options.textOverride === "local" ? [LOCAL_TEXT_MODEL] : [primary, fallback];
      throw new AiNotConfiguredError(
        wanted
          .filter(Boolean)
          .map((r) => splitModelRef(r!).provider)
          .join(", "),
      );
    }

    const messages: ChatMessage[] = task.messages ?? [{ role: "user", content: task.user ?? "" }];
    let lastReason = "no provider configured";
    let streamed = false;
    for (const { ref, provider, model } of candidates) {
      const request: ObjectRequest<T> = {
        task: taskName,
        model,
        system: task.system,
        cacheSystem: task.cacheSystem,
        messages,
        schema: task.schema,
        maxTokens: task.maxTokens ?? (stream ? 32000 : 16000),
        effort: task.effort ?? config.effort,
      };
      const started = Date.now();
      const base = { userId: ctx.userId, task: taskName, tier, promptVersion: task.promptVersion };
      try {
        if (streamed) stream?.onRestart?.();
        let result: ObjectResult<T>;
        if (stream && provider.streamObject) {
          result = await provider.streamObject(request, {
            signal: stream.signal,
            onDelta: (text) => {
              streamed = true;
              stream.onDelta(text);
            },
          });
        } else {
          result = await provider.generateObject(request);
          if (stream && result.object !== null) {
            streamed = true;
            stream.onDelta(JSON.stringify(result.object));
          }
        }
        const servedRef = result.servedBy ? `${splitModelRef(ref).provider}/${result.servedBy}` : ref;
        const meteredRef = this.routing.models[servedRef] ? servedRef : ref;
        const status = result.object !== null ? "ok" : result.stopReason === "refusal" ? "refusal" : "incomplete";
        await this.meter({
          ...base,
          model: meteredRef,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          cachedInputTokens: result.cachedInputTokens,
          costUsd: costUsd(this.routing, meteredRef, result),
          latencyMs: Date.now() - started,
          status,
        });
        if (result.object !== null) return { object: result.object, model: meteredRef, tier, degraded };
        lastReason = `${ref} stopped with ${result.stopReason ?? "no output"}`;
      } catch (error) {
        if (error instanceof AiAbortedError) {
          await this.meter({
            ...base,
            model: ref,
            inputTokens: error.partial.inputTokens,
            outputTokens: error.partial.outputTokens,
            cachedInputTokens: 0,
            costUsd: costUsd(this.routing, ref, error.partial),
            latencyMs: Date.now() - started,
            status: "cancelled",
          });
          throw error;
        }
        await this.meter({
          ...base,
          model: ref,
          inputTokens: 0,
          outputTokens: 0,
          cachedInputTokens: 0,
          costUsd: 0,
          latencyMs: Date.now() - started,
          status: "error",
        });
        lastReason = `${ref}: ${error instanceof Error ? error.message : String(error)}`;
      }
      if (stream?.signal?.aborted) throw new AiAbortedError({ inputTokens: 0, outputTokens: 0 });
    }
    throw new AiCallFailedError(taskName, lastReason);
  }

  private candidates(taskName: string, tier: TextTier) {
    const refs =
      this.options.textOverride === "local"
        ? [LOCAL_TEXT_MODEL]
        : [this.routing.tiers[tier].primary, this.routing.tiers[tier].fallback].filter((x): x is string => Boolean(x));
    return refs.flatMap((ref) => {
      const { provider: name, model } = splitModelRef(ref);
      const provider = this.options.text[name];
      if (!provider || (provider.supports && !provider.supports(taskName))) return [];
      return [{ ref, provider, model }];
    });
  }

  private embedTarget() {
    const { primary, dimensions } = this.routing.tiers.embed;
    const ref = this.options.embedOverride === "local" ? LOCAL_EMBED_MODEL : primary;
    const { provider, model } = splitModelRef(ref);
    return { provider: this.options.embed[provider], model, ref, dimensions };
  }

  private taskConfig(task: string) {
    const config = this.routing.tasks[task];
    if (!config) throw new Error(`Unknown AI task "${task}": add it to packages/ai/routing.yaml`);
    return config;
  }

  private async meter(record: UsageRecord) {
    if (record.userId) {
      const cached = this.spendCache.get(record.userId);
      if (cached) cached.usd += record.costUsd;
    }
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
 * - AI_TEXT_PROVIDER=local switches text tasks to the development provider (tests and local
 *   demos only: it answers extractively from the passages it is given, with no model).
 */
export function gatewayFromEnv(
  options: { meter?: Meter; spend?: SpendLookup; localHandlers?: Record<string, LocalTaskHandler> } = {},
  env: NodeJS.ProcessEnv = process.env,
): Gateway {
  const text: Record<string, TextProvider> = {};
  const embed: Record<string, EmbedProvider> = { local: new LocalHashEmbedProvider() };
  if (env.ANTHROPIC_API_KEY) text.anthropic = new AnthropicProvider();
  if (env.OPENAI_API_KEY) embed.openai = new OpenAIEmbedProvider();
  const localText = env.AI_TEXT_PROVIDER === "local";
  if (localText) text.local = new LocalTextProvider(options.localHandlers ?? {});
  return new Gateway({
    text,
    embed,
    meter: options.meter,
    spend: options.spend,
    embedOverride: env.AI_EMBED_PROVIDER === "local" ? "local" : undefined,
    textOverride: localText ? "local" : undefined,
  });
}
