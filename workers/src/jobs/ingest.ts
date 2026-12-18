import { AiNotConfiguredError } from "@lp/ai";
import {
  chunkBlocks,
  contentMatchesKind,
  embeddingInput,
  contextHeader,
  FILE_KINDS,
  parseFile,
  type FileKind,
} from "@lp/ingestion";
import type { WorkerContext } from "../context";
import { PermanentJobError } from "../errors";
import { Queue } from "../queue";

export interface IngestMessage {
  source_id: string;
  index_version: number;
}

interface SourceRow {
  id: string;
  user_id: string;
  space_id: string;
  kind: string;
  title: string;
  storage_path: string | null;
  index_version: number;
  status: string;
}

const MAX_PAGES = 500; // FR-SRC-01
const UPLOADABLE: FileKind[] = ["pdf", "docx", "markdown", "text"];

/**
 * FR-SRC-06/07: parse → structure-aware chunks → context header → embed → store.
 * Idempotent: a retry rewrites the same index_version; a stale message (the source was
 * re-processed or deleted since) is acknowledged and ignored.
 */
export async function runIngest(ctx: WorkerContext, msg: IngestMessage): Promise<"done" | "stale"> {
  const source = await loadSource(ctx, msg.source_id);
  if (!source || source.index_version !== msg.index_version) return "stale";

  await setStage(ctx, source, "processing", "Reading your document");
  if (!source.storage_path) throw new PermanentJobError("This source has no file attached.");
  const kind = source.kind as FileKind;
  if (!UPLOADABLE.includes(kind)) throw new PermanentJobError("This kind of source isn't supported yet.");

  const bytes = await ctx.download(source.storage_path);
  if (!contentMatchesKind(bytes, kind)) {
    throw new PermanentJobError(`This file doesn't look like a valid ${FILE_KINDS[kind].label}. Try exporting it again.`);
  }

  let parsed;
  try {
    parsed = await parseFile(kind, bytes);
  } catch (error) {
    ctx.log("ingest.parse_failed", { sourceId: source.id, reason: error instanceof Error ? error.name : "unknown" });
    throw new PermanentJobError("We couldn't read this file. It may be damaged or password-protected.");
  }
  if (parsed.pageCount && parsed.pageCount > MAX_PAGES) {
    throw new PermanentJobError(`This document has ${parsed.pageCount} pages; the limit is ${MAX_PAGES}. Try splitting it.`);
  }
  if (parsed.pageCount && parsed.lowTextPages && parsed.lowTextPages.length === parsed.pageCount) {
    // ADR-004 / FR-SRC-05 (P1): OCR for scanned pages arrives after the MVP core.
    throw new PermanentJobError("This PDF looks scanned (no selectable text). Scanned PDFs aren't supported yet.");
  }

  const chunks = chunkBlocks(parsed.blocks);
  if (!chunks.length) throw new PermanentJobError("We couldn't find any readable text in this file.");

  const docTitle = source.title || parsed.title || "Untitled";
  const headers = chunks.map((c) => contextHeader(docTitle, c.headingPath));

  await setStage(ctx, source, "processing", `Indexing ${chunks.length} passages`);
  let vectors: number[][];
  try {
    ({ vectors } = await ctx.gateway.embed(
      "ingest.embedChunks",
      chunks.map((c, i) => embeddingInput(headers[i]!, c.content)),
      { userId: source.user_id },
    ));
  } catch (error) {
    if (error instanceof AiNotConfiguredError) {
      throw new PermanentJobError("Indexing isn't set up on this server yet. Please try again later.");
    }
    throw error;
  }

  const client = await ctx.db.connect();
  try {
    await client.query("begin");
    // Lock the source and re-check: it may have been deleted or re-processed meanwhile.
    const { rows } = await client.query<{ index_version: number }>(
      "select index_version from public.sources where id = $1 for update",
      [source.id],
    );
    if (rows[0]?.index_version !== msg.index_version) {
      await client.query("rollback");
      return "stale";
    }
    await client.query("delete from public.source_chunks where source_id = $1", [source.id]);

    const rowsJson = chunks.map((c, i) => ({
      ordinal: c.ordinal,
      content: c.content,
      context_header: headers[i],
      heading_path: c.headingPath,
      page_start: c.pageStart,
      page_end: c.pageEnd,
      token_count: c.tokenCount,
      embedding: `[${vectors[i]!.join(",")}]`,
    }));
    for (let i = 0; i < rowsJson.length; i += 100) {
      await client.query(
        `insert into public.source_chunks
           (user_id, source_id, space_id, index_version, ordinal, content, context_header, heading_path,
            page_start, page_end, token_count, embedding)
         select $1, $2, $3, $4, x.ordinal, x.content, x.context_header, x.heading_path,
                x.page_start, x.page_end, x.token_count, x.embedding::extensions.vector
           from jsonb_to_recordset($5::jsonb) as x(
             ordinal int, content text, context_header text, heading_path text[],
             page_start int, page_end int, token_count int, embedding text)`,
        [source.user_id, source.id, source.space_id, msg.index_version, JSON.stringify(rowsJson.slice(i, i + 100))],
      );
    }
    await client.query(
      `update public.sources
          set status = 'ready', stage = null, error = null, chunk_count = $2, page_count = $3,
              processed_at = now(), concepts_status = 'pending'
        where id = $1`,
      [source.id, chunks.length, parsed.pageCount ?? null],
    );
    await Queue.send(client, "concepts", { source_id: source.id, index_version: msg.index_version });
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  ctx.log("ingest.done", { sourceId: source.id, chunks: chunks.length, pages: parsed.pageCount ?? null });
  return "done";
}

/** Marks a source failed with a message the learner can read. */
export async function failSource(ctx: WorkerContext, sourceId: string, indexVersion: number, message: string) {
  await ctx.db.query(
    `update public.sources set status = 'failed', stage = null, error = $3, concepts_status = 'skipped'
      where id = $1 and index_version = $2`,
    [sourceId, indexVersion, message.slice(0, 500)],
  );
}

export async function noteRetry(ctx: WorkerContext, sourceId: string, indexVersion: number) {
  await ctx.db.query(
    `update public.sources set stage = 'Taking longer than usual — retrying shortly'
      where id = $1 and index_version = $2 and status <> 'ready'`,
    [sourceId, indexVersion],
  );
}

async function loadSource(ctx: WorkerContext, id: string): Promise<SourceRow | null> {
  const { rows } = await ctx.db.query<SourceRow>(
    "select id, user_id, space_id, kind, title, storage_path, index_version, status from public.sources where id = $1",
    [id],
  );
  return rows[0] ?? null;
}

async function setStage(ctx: WorkerContext, source: SourceRow, status: string, stage: string) {
  await ctx.db.query("update public.sources set status = $2, stage = $3 where id = $1 and index_version = $4", [
    source.id,
    status,
    stage,
    source.index_version,
  ]);
}
