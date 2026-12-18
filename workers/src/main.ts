import { createContextFromEnv, type WorkerContext } from "./context";
import { PermanentJobError } from "./errors";
import { runConcepts, setConceptsStatus, type ConceptsMessage } from "./jobs/concepts";
import { failSource, noteRetry, runIngest, type IngestMessage } from "./jobs/ingest";
import { backoffSeconds, MAX_ATTEMPTS, Queue, type QueueMessage, type QueueName } from "./queue";

/** Seconds a message stays hidden while a job runs; longer than any expected job. */
const VISIBILITY = 300;

/**
 * Processes one message from a queue, if any. Returns false when the queue was empty.
 * Failure policy (ADR-003): learner-actionable errors fail at once; others retry with
 * exponential backoff and go to the archive (dead letter) after MAX_ATTEMPTS.
 */
export async function processNext(ctx: WorkerContext, queue: Queue, name: QueueName): Promise<boolean> {
  const [msg] = await queue.read<IngestMessage | ConceptsMessage>(name, VISIBILITY, 1);
  if (!msg) return false;
  const started = Date.now();
  try {
    const outcome = name === "ingest" ? await runIngest(ctx, msg.body) : await runConcepts(ctx, msg.body);
    await queue.delete(name, msg.msgId);
    ctx.log("job.finished", { queue: name, msgId: msg.msgId, outcome, ms: Date.now() - started });
  } catch (error) {
    await handleFailure(ctx, queue, name, msg, error);
  }
  return true;
}

async function handleFailure(
  ctx: WorkerContext,
  queue: Queue,
  name: QueueName,
  msg: QueueMessage<IngestMessage | ConceptsMessage>,
  error: unknown,
) {
  const permanent = error instanceof PermanentJobError;
  const exhausted = msg.readCount >= MAX_ATTEMPTS;
  ctx.log("job.failed", {
    queue: name,
    msgId: msg.msgId,
    attempt: msg.readCount,
    permanent,
    error: error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 300) : "unknown",
  });

  if (permanent || exhausted) {
    if (name === "ingest") {
      const text = permanent
        ? (error as Error).message
        : "Something went wrong while processing this source. Try re-processing it.";
      await failSource(ctx, msg.body.source_id, msg.body.index_version, text);
    } else {
      await setConceptsStatus(ctx, msg.body.source_id, msg.body.index_version, "failed");
    }
    await queue.archive(name, msg.msgId);
    return;
  }
  if (name === "ingest") await noteRetry(ctx, msg.body.source_id, msg.body.index_version);
  await queue.retryIn(name, msg.msgId, backoffSeconds(msg.readCount));
}

async function main() {
  const drain = process.argv.includes("--drain");
  const ctx = createContextFromEnv();
  const queue = new Queue(ctx.db);
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  ctx.log("worker.started", {
    mode: drain ? "drain" : "loop",
    embeddings: ctx.gateway.canRun("ingest.embedChunks") ? "configured" : "not configured",
    concepts: ctx.gateway.canRun("ingest.extractConcepts") ? "configured" : "not configured",
  });

  while (!stopping) {
    const didIngest = await processNext(ctx, queue, "ingest");
    const didConcepts = await processNext(ctx, queue, "concepts");
    if (!didIngest && !didConcepts) {
      if (drain) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  await ctx.db.end();
  ctx.log("worker.stopped");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
