import type { Pool, PoolClient } from "pg";

export interface QueueMessage<T> {
  msgId: number;
  readCount: number;
  body: T;
}

export type QueueName = "ingest" | "concepts";

/** Thin wrapper over pgmq (ADR-003). Messages carry IDs only. */
export class Queue {
  constructor(private readonly db: Pool) {}

  /** Reads up to `qty` messages and hides them for `visibilitySeconds`. */
  async read<T>(queue: QueueName, visibilitySeconds: number, qty = 1): Promise<QueueMessage<T>[]> {
    const { rows } = await this.db.query<{ msg_id: string; read_ct: number; message: T }>(
      "select msg_id, read_ct, message from pgmq.read($1, $2, $3)",
      [queue, visibilitySeconds, qty],
    );
    return rows.map((r) => ({ msgId: Number(r.msg_id), readCount: r.read_ct, body: r.message }));
  }

  /** Done: remove the message. */
  async delete(queue: QueueName, msgId: number): Promise<void> {
    await this.db.query("select pgmq.delete($1, $2::bigint)", [queue, msgId]);
  }

  /** Dead letter: keep the message in the queue's archive table for inspection. */
  async archive(queue: QueueName, msgId: number): Promise<void> {
    await this.db.query("select pgmq.archive($1, $2::bigint)", [queue, msgId]);
  }

  /** Retry later: make the message visible again after `seconds`. */
  async retryIn(queue: QueueName, msgId: number, seconds: number): Promise<void> {
    await this.db.query("select pgmq.set_vt($1, $2::bigint, $3)", [queue, msgId, seconds]);
  }

  static async send(client: PoolClient | Pool, queue: QueueName, body: unknown): Promise<void> {
    await client.query("select pgmq.send($1, $2::jsonb)", [queue, JSON.stringify(body)]);
  }
}

/** Exponential backoff for attempt n (1-based): 30 s, 2 min, 8 min, 32 min. */
export function backoffSeconds(attempt: number): number {
  return Math.min(30 * 4 ** (attempt - 1), 3600);
}

export const MAX_ATTEMPTS = 5;
