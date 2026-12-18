import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";

const modelRef = z.string().regex(/^[a-z0-9-]+\/[A-Za-z0-9._-]+$/, "expected provider/model");

const routingSchema = z.object({
  tiers: z.object({
    fast: z.object({ primary: modelRef, fallback: modelRef.optional() }),
    main: z.object({ primary: modelRef, fallback: modelRef.optional() }),
    deep: z.object({ primary: modelRef, fallback: modelRef.optional() }),
    embed: z.object({ primary: modelRef, dimensions: z.number().int().positive() }),
  }),
  tasks: z.record(z.string(), z.enum(["fast", "main", "deep", "embed"])),
  models: z.record(
    modelRef,
    z.object({ input: z.number().min(0), output: z.number().min(0), cachedInput: z.number().min(0).optional() }),
  ),
});

export type Routing = z.infer<typeof routingSchema>;
export type Tier = keyof Routing["tiers"];
export type TextTier = Exclude<Tier, "embed">;

export function parseRouting(yamlText: string): Routing {
  const routing = routingSchema.parse(parse(yamlText));
  for (const [task, tier] of Object.entries(routing.tasks)) {
    if (!routing.tiers[tier]) throw new Error(`Task ${task} names unknown tier ${tier}`);
  }
  return routing;
}

let cached: Routing | undefined;

/** The routing in packages/ai/routing.yaml. */
export function loadRouting(): Routing {
  cached ??= parseRouting(readFileSync(new URL("../routing.yaml", import.meta.url), "utf8"));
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
