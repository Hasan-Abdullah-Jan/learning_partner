// Loads the golden set into a throwaway Space inside an open transaction, and searches it as
// the learner (RLS applies, exactly as in the app). Shared by the retrieval and grounding evals.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { RetrievedChunk } from "../src/companion/context";
import type { SearchChunks } from "../src/companion/retrieval";
import type { GoldenSet } from "./golden";

export interface GoldenPassage {
  docId: string;
  sourceId: string;
  sourceTitle: string;
  content: string;
  headingPath: string[];
  pageStart: number | null;
  pageEnd: number | null;
}

export interface GoldenSpace {
  userId: string;
  spaceId: string;
  /** source_chunks.id → the golden passage it holds. */
  passages: Map<string, GoldenPassage>;
}

/** Call inside `begin`; roll back afterwards. Ends with the session acting as the learner. */
export async function createGoldenSpace(
  db: pg.Client,
  golden: GoldenSet,
  chunkVectors: number[][],
): Promise<GoldenSpace> {
  const userId = randomUUID();
  const spaceId = randomUUID();
  await db.query("insert into auth.users (id) values ($1)", [userId]);
  await db.query("insert into public.spaces (id, user_id, title) values ($1, $2, 'Golden set')", [spaceId, userId]);

  const sources = new Map<string, { id: string; title: string }>();
  for (const doc of golden.documents) {
    const id = randomUUID();
    sources.set(doc.id, { id, title: doc.title });
    // status 'ready' skips the ingest queue trigger; chunks are written directly below.
    await db.query(
      `insert into public.sources (id, user_id, space_id, kind, title, size_bytes, status)
       values ($1, $2, $3, $4, $5, 0, 'ready')`,
      [id, userId, spaceId, doc.format, doc.title],
    );
  }

  const passages = new Map<string, GoldenPassage>();
  for (const [i, chunk] of golden.chunks.entries()) {
    const source = sources.get(chunk.docId)!;
    const { rows } = await db.query<{ id: string }>(
      `insert into public.source_chunks
         (user_id, source_id, space_id, index_version, ordinal, content, context_header, heading_path, page_start, page_end, embedding)
       values ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10::extensions.vector) returning id`,
      [
        userId,
        source.id,
        spaceId,
        chunk.ordinal,
        chunk.content,
        chunk.header,
        chunk.headingPath,
        chunk.pageStart,
        chunk.pageEnd,
        `[${chunkVectors[i]!.join(",")}]`,
      ],
    );
    passages.set(rows[0]!.id, {
      docId: chunk.docId,
      sourceId: source.id,
      sourceTitle: source.title,
      content: chunk.content,
      headingPath: chunk.headingPath,
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
    });
  }

  // Query as the learner from here on.
  await db.query("set local role authenticated");
  // Both forms: Supabase reads request.jwt.claims; the plain-Postgres auth stub in CI reads claim.sub.
  await db.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [
    JSON.stringify({ sub: userId, role: "authenticated" }),
    userId,
  ]);
  return { userId, spaceId, passages };
}

/** Production hybrid search (public.match_chunks) over the golden Space. */
export function goldenSearch(db: pg.Client, space: GoldenSpace): SearchChunks {
  return async ({ embedding, text, k }) => {
    const { rows } = await db.query<{ chunk_id: string; rrf_score: number }>(
      "select chunk_id, rrf_score from public.match_chunks($1, $2::extensions.vector, $3, $4)",
      [space.spaceId, `[${embedding.join(",")}]`, text, k],
    );
    return rows.map((r): RetrievedChunk => {
      const p = space.passages.get(r.chunk_id)!;
      return {
        chunkId: r.chunk_id,
        sourceId: p.sourceId,
        sourceTitle: p.sourceTitle,
        headingPath: p.headingPath,
        pageStart: p.pageStart,
        pageEnd: p.pageEnd,
        content: p.content,
        score: Number(r.rrf_score),
      };
    });
  };
}
