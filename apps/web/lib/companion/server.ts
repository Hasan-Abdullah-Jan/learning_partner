import "server-only";
import { createGatewayFromEnv, type RetrievedChunk, type SearchChunks, type UsageRecord } from "@lp/ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

type Client = SupabaseClient<Database>;

/**
 * The AI gateway for one request, acting as the signed-in learner: usage is metered to
 * their account and their daily budget is read from it (FR-OPS-01, 02). The database
 * functions check every value, so the web app needs no secret key.
 */
export function gatewayForLearner(supabase: Client) {
  return createGatewayFromEnv({
    meter: async (r: UsageRecord) => {
      const { error } = await supabase.rpc("record_ai_usage", {
        p_task: r.task,
        p_tier: r.tier,
        p_model: r.model,
        p_prompt_version: r.promptVersion ?? "",
        p_input_tokens: Math.max(0, Math.round(r.inputTokens)),
        p_output_tokens: Math.max(0, Math.round(r.outputTokens)),
        p_cached_input_tokens: Math.max(0, Math.round(r.cachedInputTokens)),
        p_cost_usd: Math.max(0, r.costUsd),
        p_latency_ms: Math.max(0, Math.round(r.latencyMs)),
        p_status: r.status,
      });
      if (error) throw new Error(error.message);
    },
    spend: async () => {
      const { data, error } = await supabase.rpc("ai_spend_today");
      if (error) throw new Error(error.message);
      return Number(data ?? 0);
    },
  });
}

/** Hybrid search in one Space through match_chunks, then the passages' text and source titles. */
export function searchForSpace(supabase: Client, spaceId: string): SearchChunks {
  return async ({ embedding, text, k }) => {
    const { data: hits, error } = await supabase.rpc("match_chunks", {
      p_space_id: spaceId,
      p_query_embedding: JSON.stringify(embedding),
      p_query_text: text,
      p_k: k,
    });
    if (error) throw new Error(`Search failed: ${error.message}`);
    if (!hits?.length) return [];
    const { data: rows, error: rowError } = await supabase
      .from("source_chunks")
      .select("id, source_id, content, heading_path, page_start, page_end, source:sources(title)")
      .in(
        "id",
        hits.map((h) => h.chunk_id),
      );
    if (rowError) throw new Error(`Could not load passages: ${rowError.message}`);
    const byId = new Map(rows.map((r) => [r.id, r]));
    return hits.flatMap((h): RetrievedChunk[] => {
      const r = byId.get(h.chunk_id);
      if (!r) return [];
      return [
        {
          chunkId: r.id,
          sourceId: r.source_id,
          sourceTitle: r.source?.title ?? "Untitled source",
          headingPath: r.heading_path,
          pageStart: r.page_start,
          pageEnd: r.page_end,
          content: r.content,
          score: h.rrf_score,
        },
      ];
    });
  };
}

/** A session title from the learner's first message: its first line, cut at a word. */
export function sessionTitle(message: string): string {
  const line = message.trim().split("\n")[0]!.replace(/\s+/g, " ");
  if (line.length <= 80) return line;
  const cut = line.slice(0, 80);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40))}…`;
}
