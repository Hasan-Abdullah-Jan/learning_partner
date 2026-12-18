/**
 * Runs the ingestion and concept jobs against a real PostgreSQL with all migrations.
 * Needs TEST_DATABASE_URL (a server with vector and pgmq, e.g. the local Supabase DB);
 * skipped otherwise. Each run creates and drops its own database.
 */
import { readdirSync, readFileSync } from "node:fs";
import { Gateway, hashEmbed, LocalHashEmbedProvider, loadRouting, type ObjectRequest, type TextProvider } from "@lp/ai";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkerContext } from "../src/context";
import { processNext } from "../src/main";
import { Queue } from "../src/queue";

const baseUrl = process.env.TEST_DATABASE_URL;
const root = new URL("../../", import.meta.url);
const dbName = `lp_worker_test_${process.pid}`;
const USER = "11111111-1111-1111-1111-111111111111";
const SPACE = "aaaaaaaa-0000-0000-0000-000000000001";

describe.skipIf(!baseUrl)("worker jobs (integration)", () => {
  let admin: pg.Client;
  let db: pg.Pool;
  const files = new Map<string, Uint8Array>();
  const logs: string[] = [];
  let textCalls: ObjectRequest<unknown>[] = [];
  let textProvider: TextProvider | undefined;

  const ctx = (): WorkerContext => ({
    db,
    async download(path) {
      const f = files.get(path);
      if (!f) throw new Error("not found");
      return f;
    },
    gateway: new Gateway({
      routing: loadRouting(),
      text: textProvider ? { anthropic: textProvider } : {},
      embed: { local: new LocalHashEmbedProvider() },
      embedOverride: "local",
      meter: async (r) => {
        await db.query("insert into public.ai_usage (user_id, task, tier, model, status) values ($1, $2, $3, $4, $5)", [
          r.userId,
          r.task,
          r.tier,
          r.model,
          r.status,
        ]);
      },
    }),
    log: (event) => logs.push(event),
  });

  async function addSource(id: string, kind: string, title: string, file: Uint8Array) {
    const path = `${USER}/${id}/file`;
    files.set(path, file);
    await db.query(
      "insert into public.sources (id, user_id, space_id, kind, title, storage_path, size_bytes) values ($1, $2, $3, $4, $5, $6, $7)",
      [id, USER, SPACE, kind, title, path, file.length],
    );
  }

  async function drain() {
    const queue = new Queue(db);
    while ((await processNext(ctx(), queue, "ingest")) || (await processNext(ctx(), queue, "concepts"))) {
      // keep going
    }
  }

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: baseUrl });
    await admin.connect();
    await admin.query(`drop database if exists ${dbName} with (force)`);
    await admin.query(`create database ${dbName}`);
    const url = baseUrl!.replace(/\/[^/]*$/, `/${dbName}`);
    db = new pg.Pool({ connectionString: url, max: 3 });
    await db.query(readFileSync(new URL("supabase/sql-tests/stub_auth.sql", root), "utf8"));
    const migrations = new URL("supabase/migrations/", root);
    for (const f of readdirSync(migrations).sort()) await db.query(readFileSync(new URL(f, migrations), "utf8"));
    await db.query("insert into auth.users (id) values ($1)", [USER]);
    await db.query("insert into public.spaces (id, user_id, title) values ($1, $2, 'Biology')", [SPACE, USER]);
  });

  afterAll(async () => {
    await db?.end();
    await admin?.query(`drop database if exists ${dbName} with (force)`);
    await admin?.end();
  });

  it("indexes a PDF into chunks with pages, headings, context headers and embeddings", async () => {
    const pdf = new Uint8Array(readFileSync(new URL("packages/ingestion/test/fixtures/sample.pdf", root)));
    await addSource("cccccccc-0000-0000-0000-000000000001", "pdf", "Plant Energy notes", pdf);
    await drain();

    const { rows: [source] } = await db.query(
      "select status, stage, error, chunk_count, page_count, concepts_status from public.sources where id = 'cccccccc-0000-0000-0000-000000000001'",
    );
    expect(source).toMatchObject({ status: "ready", stage: null, error: null, page_count: 5, concepts_status: "skipped" });
    const { rows: chunks } = await db.query(
      `select ordinal, context_header, heading_path, page_start, page_end, embedding is not null as embedded
         from public.source_chunks where source_id = 'cccccccc-0000-0000-0000-000000000001' order by ordinal`,
    );
    expect(chunks.length).toBe(source.chunk_count);
    expect(chunks[0]).toMatchObject({ context_header: "Plant Energy notes › Plant Energy › Light reactions", page_start: 1, embedded: true });
    for (const c of chunks) expect(c.page_end).toBeGreaterThanOrEqual(c.page_start);

    // Hybrid search finds the right passage through the dev embedder + full text.
    const { rows: hits } = await db.query(
      `select c.content from public.match_chunks($1, $2::extensions.vector, 'Calvin cycle carbon dioxide', 3) m
         join public.source_chunks c on c.id = m.chunk_id`,
      [SPACE, `[${hashEmbed("Calvin cycle carbon dioxide", 1536).join(",")}]`],
    );
    expect(hits[0]?.content).toContain("Calvin cycle fixes carbon dioxide");
  });

  it("fails a file whose bytes don't match its type, with a message for the learner", async () => {
    await addSource("cccccccc-0000-0000-0000-000000000002", "pdf", "Fake", new TextEncoder().encode("MZ not a pdf"));
    await drain();
    const { rows: [source] } = await db.query(
      "select status, error from public.sources where id = 'cccccccc-0000-0000-0000-000000000002'",
    );
    expect(source.status).toBe("failed");
    expect(source.error).toMatch(/doesn't look like a valid PDF/);
    const { rows: archived } = await db.query("select count(*)::int as n from pgmq.a_ingest");
    expect(archived[0].n).toBe(1);
  });

  it("proposes grounded concepts with prerequisite edges, and re-processing keeps accepted ones", async () => {
    textCalls = [];
    textProvider = {
      name: "anthropic",
      async generateObject<T>(request: ObjectRequest<T>) {
        textCalls.push(request as ObjectRequest<unknown>);
        return {
          object: {
            concepts: [
              {
                name: "Calvin cycle",
                definition: "The cycle that fixes carbon dioxide into sugars.",
                passage: 1, // the small document is a single chunk
                quote: "The Calvin cycle fixes carbon dioxide into sugars using ATP and NADPH.",
                importance: 0.9,
                prerequisites: ["Light-dependent reactions"],
              },
              {
                name: "Light-dependent reactions",
                definition: "Reactions in the thylakoid membranes that need light.",
                passage: 1,
                quote: "The light-dependent reactions take place in the thylakoid membranes.",
                importance: 0.8,
                prerequisites: [],
              },
              { name: "Invented", definition: "Not in the text.", passage: 1, quote: "Photosynthesis happens on Mars at night.", importance: 0.5, prerequisites: [] },
            ],
          } as T,
          stopReason: "end_turn",
          inputTokens: 100,
          outputTokens: 50,
          cachedInputTokens: 0,
        };
      },
    };
    const md = "# Plants\n\n## Light\n\nThe light-dependent reactions take place in the thylakoid membranes.\n\n## Dark\n\nThe Calvin cycle fixes carbon dioxide into sugars using ATP and NADPH.";
    await addSource("cccccccc-0000-0000-0000-000000000003", "markdown", "Plants", new TextEncoder().encode(md));
    await drain();

    const { rows: concepts } = await db.query(
      "select name, status, citation_quote, definition_chunk_id is not null as cited from public.concepts where source_id = 'cccccccc-0000-0000-0000-000000000003' order by name",
    );
    expect(concepts.map((c) => c.name)).toEqual(["Calvin cycle", "Light-dependent reactions"]);
    expect(concepts.every((c) => c.status === "proposed" && c.cited)).toBe(true);
    const { rows: edges } = await db.query(
      `select f.name as from_name, t.name as to_name from public.concept_edges e
         join public.concepts f on f.id = e.from_concept join public.concepts t on t.id = e.to_concept`,
    );
    expect(edges).toEqual([{ from_name: "Light-dependent reactions", to_name: "Calvin cycle" }]);
    expect(textCalls[0]!.model).toBe("claude-opus-5-5");
    const { rows: usage } = await db.query("select count(*)::int as n from public.ai_usage where task = 'ingest.extractConcepts'");
    expect(usage[0].n).toBe(1);

    // The learner accepts one concept, then re-processes: the accepted one survives untouched.
    await db.query("update public.concepts set status = 'accepted', name = 'The Calvin cycle' where name = 'Calvin cycle'");
    await db.query("update public.sources set status = 'pending', index_version = index_version + 1 where id = 'cccccccc-0000-0000-0000-000000000003'");
    await drain();
    const { rows: after } = await db.query(
      "select name, status from public.concepts where space_id = $1 and merged_into is null order by name",
      [SPACE],
    );
    expect(after).toEqual([
      { name: "Calvin cycle", status: "proposed" },
      { name: "Light-dependent reactions", status: "proposed" },
      { name: "The Calvin cycle", status: "accepted" },
    ]);
  });
});
