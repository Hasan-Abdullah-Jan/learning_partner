import { createGatewayFromEnv, type Gateway, type UsageRecord } from "@lp/ai";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import pg from "pg";

/** Everything a job needs. Built once per process; tests pass their own. */
export interface WorkerContext {
  db: pg.Pool;
  /** Reads a stored source file. */
  download(path: string): Promise<Uint8Array>;
  gateway: Gateway;
  log(event: string, fields?: Record<string, unknown>): void;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name} (see docs/SETUP.md)`);
  return value;
}

export function createContextFromEnv(): WorkerContext {
  // The worker connects as the database owner: it bypasses RLS and must only act on the
  // IDs in queue messages. Never expose this connection string to the browser.
  const db = new pg.Pool({ connectionString: required("DATABASE_URL"), max: 4 });
  const storage: SupabaseClient = createClient(required("SUPABASE_URL"), required("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const meter = async (r: UsageRecord) => {
    await db.query(
      `insert into public.ai_usage
         (user_id, task, tier, model, prompt_version, input_tokens, output_tokens, cached_input_tokens, cost_usd, latency_ms, status)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [r.userId, r.task, r.tier, r.model, r.promptVersion, r.inputTokens, r.outputTokens, r.cachedInputTokens, r.costUsd, r.latencyMs, r.status],
    );
  };

  return {
    db,
    gateway: createGatewayFromEnv({ meter }),
    async download(path) {
      const { data, error } = await storage.storage.from("sources").download(path);
      if (error || !data) throw new Error(`Storage download failed: ${error?.message ?? "no data"}`);
      return new Uint8Array(await data.arrayBuffer());
    },
    log(event, fields = {}) {
      // Structured logs with IDs and counts only: never document content (PRD §20.3).
      console.log(JSON.stringify({ at: new Date().toISOString(), event, ...fields }));
    },
  };
}
