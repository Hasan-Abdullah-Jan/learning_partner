import { z } from "zod";
import type { Gateway } from "../gateway";
import { COMPANION_SYSTEM, ROUTER_PROMPT, TURN_PROMPT_VERSION, VERIFY_PROMPT } from "../prompts/companion";
import {
  assignRefs,
  buildTurnMessages,
  renderInstructions,
  trimHistory,
  type HistoryMessage,
  type Intent,
  type Passage,
  type SpaceBrief,
} from "./context";
import { fuse, rerank, type SearchChunks } from "./retrieval";
import { readPartialSegments, turnOutputSchema, type PartialSegment, type Segment } from "./segments";
import { applyVerification, checkSegments, markUnverified, verifierInput, verifierOutputSchema } from "./verify";

export const ROUTER_INTENTS = [
  "explain",
  "question_about_sources",
  "practice_request",
  "answer_to_check",
  "plan_request",
  "compare_sources",
  "brainstorm",
  "meta",
  "chit_chat",
  "safety_concern",
] as const;

/** PRD §18.2 router output, plus the rewritten search queries (§18.5 step 1) in the same call. */
export const routerOutputSchema = z.object({
  intent: z.enum(ROUTER_INTENTS),
  needs_retrieval: z.boolean(),
  search_queries: z.array(z.string()).max(3),
  concepts: z.array(z.string()),
  urgency: z.enum(["none", "deadline_soon"]),
  suggested_stance: z.enum(["explainer", "socratic", "coach", "examiner", "research", "thinking"]),
  loop_step: z.enum(["diagnose", "explain", "check", "correct", "apply", "consolidate"]),
});
export type RouterOutput = z.infer<typeof routerOutputSchema>;

export interface TurnInput {
  userId: string;
  question: string;
  intent: Intent;
  history: HistoryMessage[];
  space: SpaceBrief;
  rollingSummary: string | null;
  /** False when the Space has no ready sources: retrieval is skipped. */
  hasSources: boolean;
  /** ISO date for the turn instructions. */
  today: string;
}

/** What the browser needs to show a passage before the message is saved. */
export interface PassageInfo {
  ref: string;
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  headingPath: string[];
  pageStart: number | null;
  pageEnd: number | null;
  relevance: number | null;
}

export type TurnEvent =
  | { type: "stage"; stage: "retrieving" | "writing" | "checking" | "verifying" }
  | { type: "passages"; passages: PassageInfo[] }
  | { type: "partial"; segments: PartialSegment[] }
  | { type: "restart" }
  | { type: "checked"; segments: Segment[] }
  | { type: "verified"; segments: Segment[] };

export interface TurnResult {
  segments: Segment[];
  passages: PassageInfo[];
  route: RouterOutput | null;
  model: string;
  tier: string;
  degraded: boolean;
  /** Citation ids the model used that were not given this turn (a fabricated reference). */
  unknownRefs: string[];
  verification: "done" | "unavailable";
  reranked: boolean;
  timings: Record<string, number>;
  promptVersion: string;
}

export interface CompanionDeps {
  gateway: Gateway;
  search: SearchChunks;
}

const PARTIAL_EMIT_MS = 40;

/**
 * One Companion turn (PRD §18.2): route and first retrieval in parallel → retrieval for the
 * rewritten queries → rerank → streamed, labelled generation → deterministic checks
 * (citations, corroboration, exact quotes) → Citation Verifier.
 */
export async function runTurn(
  deps: CompanionDeps,
  input: TurnInput,
  emit: (event: TurnEvent) => void,
  signal?: AbortSignal,
): Promise<TurnResult> {
  const { gateway } = deps;
  const ctx = { userId: input.userId };
  const retrieval = gateway.routing.retrieval;
  const timings: Record<string, number> = {};
  const started = Date.now();
  const mark = (name: string) => (timings[name] = Date.now() - started);

  emit({ type: "stage", stage: "retrieving" });
  const searchOne = async (text: string) => {
    const { vectors } = await gateway.embed("companion.embedQuery", [text], ctx);
    return deps.search({ embedding: vectors[0]!, text, k: retrieval.candidates });
  };
  const firstSearch = input.hasSources ? searchOne(input.question) : Promise.resolve([]);
  firstSearch.catch(() => undefined); // awaited below; avoid an unhandled rejection meanwhile
  const route = await routeTurn(gateway, input, ctx);
  mark("route");

  let candidates: Awaited<typeof firstSearch> = [];
  if (input.hasSources && (route?.needs_retrieval ?? true)) {
    const extra = (route?.search_queries ?? [])
      .map((q) => q.trim())
      .filter((q) => q && q.toLowerCase() !== input.question.trim().toLowerCase())
      .slice(0, 2);
    const lists = await Promise.all([firstSearch, ...extra.map(searchOne)]);
    candidates = fuse(lists).slice(0, retrieval.candidates);
  }
  mark("search");

  const { passages, reranked } = retrieval.rerank
    ? await rerank(gateway, input.question, candidates, ctx, { keep: retrieval.keep })
    : { passages: assignRefs(candidates.slice(0, retrieval.keep)), reranked: false };
  mark("rerank");
  const passageInfo = passages.map(toInfo);
  emit({ type: "passages", passages: passageInfo });

  const { kept, dropped } = trimHistory(input.history);
  const instructions = renderInstructions({
    intent: input.intent,
    stance: route?.suggested_stance ?? "explainer",
    loopStep: route?.loop_step ?? "explain",
    safetyConcern: route?.intent === "safety_concern",
    space: input.space,
    rollingSummary: input.rollingSummary,
    droppedTurns: dropped,
    today: input.today,
  });

  emit({ type: "stage", stage: "writing" });
  let buffer = "";
  let lastEmit = 0;
  const outcome = await gateway.streamObject(
    "companion.turn",
    {
      system: COMPANION_SYSTEM.text,
      cacheSystem: true,
      messages: buildTurnMessages({ history: kept, question: input.question, passages, instructions }),
      schema: turnOutputSchema,
      promptVersion: TURN_PROMPT_VERSION,
    },
    ctx,
    {
      signal,
      onDelta: (text) => {
        if (buffer === "") mark("firstToken");
        buffer += text;
        const now = Date.now();
        if (now - lastEmit >= PARTIAL_EMIT_MS) {
          lastEmit = now;
          emit({ type: "partial", segments: readPartialSegments(buffer) });
        }
      },
      onRestart: () => {
        buffer = "";
        emit({ type: "restart" });
      },
    },
  );
  mark("generate");

  emit({ type: "stage", stage: "checking" });
  const checked = checkSegments(outcome.object.segments, passages);
  emit({ type: "checked", segments: checked.segments });

  let segments = checked.segments;
  let verification: TurnResult["verification"] = "done";
  if (segments.some((s) => s.verification === "pending")) {
    emit({ type: "stage", stage: "verifying" });
    const { prompt } = verifierInput(segments, passages);
    try {
      if (!gateway.canRun("companion.verify")) throw new Error("verifier not configured");
      const out = await gateway.generateObject(
        "companion.verify",
        {
          system: VERIFY_PROMPT.system,
          user: prompt,
          schema: verifierOutputSchema,
          promptVersion: VERIFY_PROMPT.version,
          maxTokens: 8000,
        },
        ctx,
      );
      segments = applyVerification(segments, out);
    } catch {
      segments = markUnverified(segments);
      verification = "unavailable";
    }
    mark("verify");
    emit({ type: "verified", segments });
  }

  return {
    segments,
    passages: passageInfo,
    route,
    model: outcome.model,
    tier: outcome.tier,
    degraded: outcome.degraded,
    unknownRefs: checked.unknownRefs,
    verification,
    reranked,
    timings,
    promptVersion: `${COMPANION_SYSTEM.version}+${TURN_PROMPT_VERSION}`,
  };
}

async function routeTurn(gateway: Gateway, input: TurnInput, ctx: { userId: string }): Promise<RouterOutput | null> {
  if (!gateway.canRun("companion.route")) return null;
  const recent = input.history
    .slice(-6)
    .map((m) => `<${m.role}>\n${m.content.slice(0, 1500)}\n</${m.role}>`)
    .join("\n");
  try {
    return await gateway.generateObject(
      "companion.route",
      {
        system: ROUTER_PROMPT.system,
        user: `<recent_conversation>\n${recent || "(none)"}\n</recent_conversation>\n\n<latest_message>\n${input.question}\n</latest_message>\n\nSpace: ${input.space.title}${input.space.goal ? ` (goal: ${input.space.goal})` : ""}. Learning intent: ${input.intent}.`,
        schema: routerOutputSchema,
        promptVersion: ROUTER_PROMPT.version,
        maxTokens: 2000,
      },
      ctx,
    );
  } catch (error) {
    // The turn can go ahead without routing: retrieve on the raw question, default stance.
    if (error instanceof Error && error.name === "BudgetExceededError") throw error;
    return null;
  }
}

function toInfo(p: Passage): PassageInfo {
  return {
    ref: p.ref,
    chunkId: p.chunkId,
    sourceId: p.sourceId,
    sourceTitle: p.sourceTitle,
    headingPath: p.headingPath,
    pageStart: p.pageStart,
    pageEnd: p.pageEnd,
    relevance: p.relevance ?? null,
  };
}
