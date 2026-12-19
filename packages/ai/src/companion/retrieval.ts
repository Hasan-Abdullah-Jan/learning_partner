import { z } from "zod";
import type { CallContext, Gateway } from "../gateway";
import { RERANK_PROMPT } from "../prompts/companion";
import { assignRefs, escapeSourceText, type Passage, type RetrievedChunk } from "./context";

/** Hybrid search in one Space (match_chunks): vector + keyword, fused with RRF. */
export type SearchChunks = (query: { embedding: number[]; text: string; k: number }) => Promise<RetrievedChunk[]>;

/**
 * PRD §18.5 query time: each query runs hybrid search; the ranked lists are fused again with
 * reciprocal rank fusion, so a passage found by several rewrites rises.
 */
export async function retrieve(
  gateway: Gateway,
  search: SearchChunks,
  queries: string[],
  ctx: CallContext,
  options: { candidates: number },
): Promise<RetrievedChunk[]> {
  const unique = [...new Set(queries.map((q) => q.trim()).filter(Boolean))].slice(0, 3);
  if (unique.length === 0) return [];
  const { vectors } = await gateway.embed("companion.embedQuery", unique, ctx);
  const lists = await Promise.all(
    unique.map((text, i) => search({ embedding: vectors[i]!, text, k: options.candidates })),
  );
  return fuse(lists).slice(0, options.candidates);
}

export function fuse(lists: RetrievedChunk[][], k = 60): RetrievedChunk[] {
  const scores = new Map<string, { chunk: RetrievedChunk; score: number }>();
  for (const list of lists) {
    list.forEach((chunk, rank) => {
      const entry = scores.get(chunk.chunkId) ?? { chunk, score: 0 };
      entry.score += 1 / (k + rank + 1);
      scores.set(chunk.chunkId, entry);
    });
  }
  return [...scores.values()].sort((a, b) => b.score - a.score).map(({ chunk, score }) => ({ ...chunk, score }));
}

export const rerankOutputSchema = z.object({
  scores: z.array(z.object({ id: z.string(), relevance: z.number().int().min(0).max(3) })),
});

const RERANK_PREVIEW_CHARS = 1200;

/**
 * Fast-tier LLM rerank to the `keep` most useful passages (PRD §18.5 step 3). Passages
 * judged unrelated are dropped, but at least two are kept so the companion can still say
 * what the sources do and don't cover. If the reranker is unavailable, rank order stands.
 */
export async function rerank(
  gateway: Gateway,
  question: string,
  chunks: RetrievedChunk[],
  ctx: CallContext,
  options: { keep: number },
): Promise<{ passages: Passage[]; reranked: boolean }> {
  if (chunks.length <= 1 || !gateway.canRun("companion.rerank")) {
    return { passages: assignRefs(chunks.slice(0, options.keep)), reranked: false };
  }
  const ids = chunks.map((_, i) => `p${i + 1}`);
  const body = chunks
    .map(
      (c, i) =>
        `<passage id="${ids[i]}" title="${c.sourceTitle.replace(/"/g, "'")}">\n${escapeSourceText(c.content.slice(0, RERANK_PREVIEW_CHARS))}\n</passage>`,
    )
    .join("\n");
  let relevance: Map<string, number>;
  try {
    const out = await gateway.generateObject(
      "companion.rerank",
      {
        system: RERANK_PROMPT.system,
        user: `<question>\n${question}\n</question>\n\n${body}`,
        schema: rerankOutputSchema,
        promptVersion: RERANK_PROMPT.version,
        maxTokens: 4000,
      },
      ctx,
    );
    relevance = new Map(out.scores.map((s) => [s.id, s.relevance]));
  } catch {
    return { passages: assignRefs(chunks.slice(0, options.keep)), reranked: false };
  }
  const ranked = chunks
    .map((chunk, i) => ({ chunk, i, relevance: relevance.get(ids[i]!) ?? 0 }))
    .sort((a, b) => b.relevance - a.relevance || a.i - b.i);
  let kept = ranked.filter((r) => r.relevance > 0).slice(0, options.keep);
  if (kept.length < 2) kept = ranked.slice(0, Math.min(2, ranked.length));
  const passages = assignRefs(kept.map((r) => r.chunk));
  kept.forEach((r, i) => (passages[i]!.relevance = r.relevance));
  return { passages, reranked: true };
}
