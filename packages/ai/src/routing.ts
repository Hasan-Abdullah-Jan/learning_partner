import { parse } from "yaml";
import { z } from "zod";
import { ROUTING_YAML } from "./routing.generated";

const modelRef = z.string().regex(/^[a-z0-9-]+\/[A-Za-z0-9._-]+$/, "expected provider/model");
const tierName = z.enum(["fast", "main", "deep", "embed"]);
const textTier = z.enum(["fast", "main", "deep"]);
const effort = z.enum(["low", "medium", "high", "xhigh", "max"]);

const routingSchema = z.object({
  tiers: z.object({
    fast: z.object({ primary: modelRef, fallback: modelRef.optional() }),
    main: z.object({ primary: modelRef, fallback: modelRef.optional() }),
    deep: z.object({ primary: modelRef, fallback: modelRef.optional() }),
    embed: z.object({ primary: modelRef, dimensions: z.number().int().positive() }),
  }),
  tasks: z.record(
    z.string(),
    z
      .union([tierName, z.object({ tier: tierName, effort: effort.optional() })])
      .transform((t) => (typeof t === "string" ? { tier: t } : t)),
  ),
  budgets: z
    .object({
      dailyUsdPerUser: z.number().positive(),
      degradeAtFraction: z.number().gt(0).lte(1),
      degradeTo: z.partialRecord(textTier, textTier).default({}),
    })
    .optional(),
  retrieval: z
    .object({
      candidates: z.number().int().positive(),
      rerank: z.boolean(),
      keep: z.number().int().positive(),
    })
    .default({ candidates: 30, rerank: false, keep: 8 }),
  models: z.record(
    modelRef,
    z.object({ input: z.number().min(0), output: z.number().min(0), cachedInput: z.number().min(0).optional() }),
  ),
});

export type Routing = z.infer<typeof routingSchema>;
export type Tier = keyof Routing["tiers"];
export type TextTier = Exclude<Tier, "embed">;

export function parseRouting(yamlText: string): Routing {
  return routingSchema.parse(parse(yamlText));
}

let cached: Routing | undefined;

/** The routing in packages/ai/routing.yaml. */
export function loadRouting(): Routing {
  cached ??= parseRouting(ROUTING_YAML);
  return cached;
}

export function splitModelRef(ref: string): { provider: string; model: string } {
  const i = ref.indexOf("/");
  return { provider: ref.slice(0, i), model: ref.slice(i + 1) };
}

/** Cost in USD from token counts and the routing price table. */
export function costUsd(
  routing: Routing,
  modelRefName: string,
  usage: { inputTokens: number; outputTokens: number; cachedInputTokens?: number },
): number {
  const price = routing.models[modelRefName];
  if (!price) return 0;
  const cached = usage.cachedInputTokens ?? 0;
  const cost =
    ((usage.inputTokens - cached) * price.input +
      cached * (price.cachedInput ?? price.input) +
      usage.outputTokens * price.output) /
    1_000_000;
  return Math.round(cost * 1e6) / 1e6;
}
