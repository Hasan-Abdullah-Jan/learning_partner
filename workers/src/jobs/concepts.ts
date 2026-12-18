import { AiNotConfiguredError, extractConcepts } from "@lp/ai";
import type { WorkerContext } from "../context";

export interface ConceptsMessage {
  source_id: string;
  index_version: number;
}

/**
 * FR-SRC-10: proposes concepts with cited definitions after a source is indexed.
 * Proposals wait for the learner's review; concepts the learner already accepted, edited
 * or merged are never overwritten, and names already in the Space are not proposed again.
 */
export async function runConcepts(ctx: WorkerContext, msg: ConceptsMessage): Promise<"done" | "stale" | "skipped"> {
  const { rows: sources } = await ctx.db.query<{
    id: string;
    user_id: string;
    space_id: string;
    title: string;
    index_version: number;
    status: string;
  }>("select id, user_id, space_id, title, index_version, status from public.sources where id = $1", [msg.source_id]);
  const source = sources[0];
  if (!source || source.index_version !== msg.index_version || source.status !== "ready") return "stale";

  if (!ctx.gateway.canRun("ingest.extractConcepts")) {
    await setConceptsStatus(ctx, source.id, msg.index_version, "skipped");
    ctx.log("concepts.skipped", { sourceId: source.id, reason: "ai_not_configured" });
    return "skipped";
  }
  await setConceptsStatus(ctx, source.id, msg.index_version, "processing");

  const { rows: chunks } = await ctx.db.query<{ id: string; heading_path: string[]; content: string }>(
    `select id, heading_path, content from public.source_chunks
      where source_id = $1 and index_version = $2 order by ordinal`,
    [source.id, msg.index_version],
  );

  let result;
  try {
    result = await extractConcepts(
      ctx.gateway,
      { title: source.title, passages: chunks.map((c) => ({ chunkId: c.id, headingPath: c.heading_path, content: c.content })) },
      { userId: source.user_id },
    );
  } catch (error) {
    if (error instanceof AiNotConfiguredError) {
      await setConceptsStatus(ctx, source.id, msg.index_version, "skipped");
      return "skipped";
    }
    throw error;
  }

  const client = await ctx.db.connect();
  try {
    await client.query("begin");
    const { rows: current } = await client.query<{ index_version: number }>(
      "select index_version from public.sources where id = $1 for update",
      [source.id],
    );
    if (current[0]?.index_version !== msg.index_version) {
      await client.query("rollback");
      return "stale";
    }
    // Replace this source's earlier, unreviewed proposals (a re-process starts fresh).
    await client.query(
      "delete from public.concepts where source_id = $1 and status = 'proposed' and merged_into is null",
      [source.id],
    );
    const { rows: existing } = await client.query<{ id: string; name: string }>(
      "select id, name from public.concepts where space_id = $1 and merged_into is null",
      [source.space_id],
    );
    const idByName = new Map(existing.map((c) => [c.name.toLowerCase(), c.id]));

    for (const c of result.concepts) {
      if (idByName.has(c.name.toLowerCase())) continue;
      const { rows } = await client.query<{ id: string }>(
        `insert into public.concepts
           (user_id, space_id, source_id, name, definition, definition_chunk_id, citation_quote, importance, status)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'proposed') returning id`,
        [source.user_id, source.space_id, source.id, c.name, c.definition, c.chunkId, c.quote, c.importance],
      );
      idByName.set(c.name.toLowerCase(), rows[0]!.id);
    }
    for (const c of result.concepts) {
      const to = idByName.get(c.name.toLowerCase());
      for (const prereq of c.prerequisites) {
        const from = idByName.get(prereq.toLowerCase());
        if (from && to && from !== to) {
          await client.query(
            "insert into public.concept_edges (user_id, from_concept, to_concept) values ($1, $2, $3) on conflict do nothing",
            [source.user_id, from, to],
          );
        }
      }
    }
    await client.query("update public.sources set concepts_status = 'ready' where id = $1", [source.id]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  ctx.log("concepts.done", {
    sourceId: source.id,
    proposed: result.concepts.length,
    rejectedUngrounded: result.rejected,
    promptVersion: result.promptVersion,
  });
  return "done";
}

export async function setConceptsStatus(ctx: WorkerContext, sourceId: string, indexVersion: number, status: string) {
  await ctx.db.query("update public.sources set concepts_status = $3 where id = $1 and index_version = $2", [
    sourceId,
    indexVersion,
    status,
  ]);
}
