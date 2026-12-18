// Retrieval eval (PRD §18.5, §22.1): loads the golden set into a throwaway Space and runs every
// answerable golden question through the production hybrid search (public.match_chunks), as the
// learner would, under RLS. Everything happens in one transaction that is rolled back.
//
//   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54322/postgres pnpm --filter @lp/ai eval:retrieval
//
// Options: --k 8            passages kept per question (PRD target: recall@8 ≥ 0.85, MRR ≥ 0.6)
//          --gate           exit 1 when below target (use with production embeddings only)
//          --json <file>    also write the full report as JSON
//
// Embeddings come from the AI gateway (OPENAI_API_KEY), or the deterministic local embedder with
// AI_EMBED_PROVIDER=local. The local embedder hashes words, so its numbers measure the keyword
// side of the pipeline only; never compare them with the targets.
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { createGatewayFromEnv } from "../src/gateway";
import { QUESTION_TYPES, loadGoldenSet, matchesEvidence, type GoldenQuestion } from "./golden";

const TARGETS = { recall: 0.85, mrr: 0.6 };

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

export interface QuestionResult {
  id: string;
  type: GoldenQuestion["type"];
  doc: string;
  /** Share of evidence quotes found in the top k (multi-passage questions may find some). */
  recall: number;
  /** 1-based rank of the first relevant passage, or null if none in the top k. */
  firstRelevantRank: number | null;
  /** Of the top k passages, which golden documents they came from (to spot cross-document confusion). */
  docsRetrieved: string[];
}

export function summarize(results: QuestionResult[]) {
  const n = results.length || 1;
  const recall = results.reduce((s, r) => s + r.recall, 0) / n;
  const mrr = results.reduce((s, r) => s + (r.firstRelevantRank ? 1 / r.firstRelevantRank : 0), 0) / n;
  const hitAt = (k: number) => results.filter((r) => r.firstRelevantRank !== null && r.firstRelevantRank <= k).length / n;
  return { questions: results.length, recall, mrr, hitAt1: hitAt(1), hitAt3: hitAt(3) };
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL ?? process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error("Set DATABASE_URL to a database with the project's migrations applied.");
  const k = Number(arg("k") ?? 8);

  const golden = await loadGoldenSet();
  const gateway = createGatewayFromEnv();
  const answerable = golden.questions.filter((q) => q.type !== "unanswerable");

  const started = Date.now();
  const { vectors: chunkVectors, model } = await gateway.embed(
    "ingest.embedChunks",
    golden.chunks.map((c) => c.embedText),
    { userId: null },
  );
  const { vectors: queryVectors } = await gateway.embed(
    "ingest.embedChunks",
    answerable.map((q) => q.question),
    { userId: null },
  );

  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  const results: QuestionResult[] = [];
  try {
    await db.query("begin");
    const user = randomUUID();
    const space = randomUUID();
    await db.query("insert into auth.users (id) values ($1)", [user]);
    await db.query("insert into public.spaces (id, user_id, title) values ($1, $2, 'Golden set')", [space, user]);

    const sourceIds = new Map<string, string>();
    for (const doc of golden.documents) {
      const id = randomUUID();
      sourceIds.set(doc.id, id);
      // status 'ready' skips the ingest queue trigger; chunks are written directly below.
      await db.query(
        `insert into public.sources (id, user_id, space_id, kind, title, size_bytes, status)
         values ($1, $2, $3, $4, $5, 0, 'ready')`,
        [id, user, space, doc.format, doc.title],
      );
    }
    const chunkDoc = new Map<string, { docId: string; content: string }>();
    for (const [i, chunk] of golden.chunks.entries()) {
      const { rows } = await db.query<{ id: string }>(
        `insert into public.source_chunks
           (user_id, source_id, space_id, index_version, ordinal, content, context_header, heading_path, embedding)
         values ($1, $2, $3, 1, $4, $5, $6, $7, $8::extensions.vector) returning id`,
        [
          user,
          sourceIds.get(chunk.docId),
          space,
          chunk.ordinal,
          chunk.content,
          chunk.header,
          chunk.headingPath,
          `[${chunkVectors[i]!.join(",")}]`,
        ],
      );
      chunkDoc.set(rows[0]!.id, { docId: chunk.docId, content: chunk.content });
    }

    // Query as the learner: RLS applies exactly as in the app.
    await db.query("set local role authenticated");
    // Both forms: Supabase reads request.jwt.claims; the plain-Postgres auth stub in CI reads claim.sub.
    await db.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [
      JSON.stringify({ sub: user, role: "authenticated" }),
      user,
    ]);

    for (const [i, q] of answerable.entries()) {
      const { rows } = await db.query<{ chunk_id: string }>(
        "select chunk_id from public.match_chunks($1, $2::extensions.vector, $3, 30) limit $4",
        [space, `[${queryVectors[i]!.join(",")}]`, q.question, k],
      );
      const top = rows.map((r) => chunkDoc.get(r.chunk_id)!);
      const found = q.evidence.filter((e) => top.some((c) => matchesEvidence(c.content, e))).length;
      const firstIdx = top.findIndex((c) => q.evidence.some((e) => matchesEvidence(c.content, e)));
      results.push({
        id: q.id,
        type: q.type,
        doc: q.doc,
        recall: found / q.evidence.length,
        firstRelevantRank: firstIdx >= 0 ? firstIdx + 1 : null,
        docsRetrieved: top.map((c) => c.docId),
      });
    }
  } finally {
    await db.query("rollback").catch(() => {});
    await db.end();
  }

  const overall = summarize(results);
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`.padStart(7);
  const line = (label: string, s: ReturnType<typeof summarize>) =>
    `${label.padEnd(24)} ${String(s.questions).padStart(3)}  ${pct(s.recall)}  ${s.mrr.toFixed(3).padStart(6)}  ${pct(s.hitAt1)}  ${pct(s.hitAt3)}`;

  console.log(`\nRetrieval eval · embeddings: ${model} · ${golden.chunks.length} passages · k=${k} · ${Date.now() - started} ms`);
  if (model.startsWith("local/")) console.log("Local hash embedder: keyword signal only. Targets apply to production embeddings.");
  console.log(`\n${"".padEnd(24)} ${"n".padStart(3)}  ${`recall@${k}`.padStart(7)}  ${"MRR".padStart(6)}  ${"hit@1".padStart(7)}  ${"hit@3".padStart(7)}`);
  console.log(line("all answerable", overall));
  for (const type of QUESTION_TYPES.filter((t) => t !== "unanswerable")) {
    console.log(line(`  ${type}`, summarize(results.filter((r) => r.type === type))));
  }
  for (const doc of golden.documents) console.log(line(`  ${doc.id}`, summarize(results.filter((r) => r.doc === doc.id))));
  const misses = results.filter((r) => r.recall < 1);
  if (misses.length) {
    console.log(`\nIncomplete (${misses.length}):`);
    for (const r of misses) {
      console.log(`  ${r.id.padEnd(10)} recall ${r.recall.toFixed(2)}  first hit ${r.firstRelevantRank ?? "—"}  ${golden.questions.find((q) => q.id === r.id)!.question}`);
    }
  }

  const report = { model, k, passages: golden.chunks.length, targets: TARGETS, overall, results };
  const jsonPath = arg("json");
  if (jsonPath) fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));

  const pass = overall.recall >= TARGETS.recall && overall.mrr >= TARGETS.mrr;
  console.log(`\nTargets recall@8 ≥ ${TARGETS.recall}, MRR ≥ ${TARGETS.mrr}: ${pass ? "met" : "not met"}`);
  if (process.argv.includes("--gate") && !pass) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
