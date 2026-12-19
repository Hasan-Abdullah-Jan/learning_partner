import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { PageShell } from "@/components/app-header";
import { findQuote } from "@/lib/companion/labels";
import { requireSpace } from "@/lib/spaces";

export const metadata: Metadata = { title: "Source" };

/**
 * Source Reader (PRD §12.3), MVP version: the source as the passages it was indexed into,
 * so every citation can link to the exact passage (#chunk-<id>) and the learner can verify it.
 */
export default function SourcePage({ params, searchParams }: PageProps<"/spaces/[spaceId]/sources/[sourceId]">) {
  return (
    <PageShell>
      <Suspense fallback={<div aria-busy="true" className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <SourceReader params={params} searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

function pageLabel(start: number | null, end: number | null) {
  if (!start) return null;
  return end && end !== start ? `pp. ${start}–${end}` : `p. ${start}`;
}

type ReaderProps = PageProps<"/spaces/[spaceId]/sources/[sourceId]">;

/** ?chunk=<id>&q=<quotation>: highlight-on-citation (FR-SRC-09). The #chunk-<id> hash scrolls to it. */
async function SourceReader({
  params,
  searchParams,
}: {
  params: ReaderProps["params"];
  searchParams: ReaderProps["searchParams"];
}) {
  const { spaceId, sourceId } = await params;
  const { chunk: focusChunk, q } = await searchParams;
  const quote = typeof q === "string" ? q.slice(0, 300) : null;
  const { space, supabase } = await requireSpace(spaceId, `/spaces/${spaceId}/sources/${sourceId}`);
  if (!z.uuid().safeParse(sourceId).success) notFound();

  const { data: source, error } = await supabase
    .from("sources")
    .select("id, title, kind, status, page_count, index_version, processed_at")
    .eq("id", sourceId)
    .eq("space_id", space.id)
    .maybeSingle();
  if (error) throw new Error(`Could not load source: ${error.message}`);
  if (!source) notFound();

  const { data: chunks, error: chunkError } = await supabase
    .from("source_chunks")
    .select("id, ordinal, content, heading_path, page_start, page_end")
    .eq("source_id", source.id)
    .eq("index_version", source.index_version)
    .order("ordinal");
  if (chunkError) throw new Error(`Could not load passages: ${chunkError.message}`);

  // Show a section heading only where it changes from the previous passage's.
  const headings = chunks.map((chunk) => chunk.heading_path.join(" › "));
  return (
    <main className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-1">
        <Link href={`/spaces/${space.id}`} className="text-sm text-primary hover:underline">
          ← {space.title}
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight">{source.title}</h1>
        <p className="text-sm text-muted-foreground">
          {chunks.length} {chunks.length === 1 ? "passage" : "passages"}
          {source.page_count ? ` · ${source.page_count} pages` : ""}
        </p>
      </header>

      {source.status !== "ready" ? (
        <p className="text-muted-foreground">
          This source isn&apos;t ready yet. Its passages appear here once processing finishes.
        </p>
      ) : (
        <ol className="space-y-4">
          {chunks.map((chunk, i) => {
            const heading = headings[i]!;
            const showHeading = heading && heading !== headings.slice(0, i).findLast(Boolean);
            const pages = pageLabel(chunk.page_start, chunk.page_end);
            return (
              <li key={chunk.id} className="space-y-2">
                {showHeading && <h2 className="pt-4 text-sm font-semibold text-muted-foreground">{heading}</h2>}
                <article
                  id={`chunk-${chunk.id}`}
                  aria-current={chunk.id === focusChunk ? "location" : undefined}
                  aria-label={`Passage ${chunk.ordinal + 1}`}
                  className="scroll-mt-6 rounded-xl border border-border p-4 target:border-primary target:bg-primary/5 target:ring-2 target:ring-primary/30 aria-[current=location]:border-primary aria-[current=location]:bg-primary/5"
                >
                  <p className="mb-2 text-xs text-muted-foreground">
                    Passage {chunk.ordinal + 1}
                    {pages && ` · ${pages}`}
                  </p>
                  <div className="whitespace-pre-wrap text-[15px] leading-relaxed">
                    <PassageText content={chunk.content} quote={chunk.id === focusChunk ? quote : null} />
                  </div>
                </article>
              </li>
            );
          })}
        </ol>
      )}
    </main>
  );
}

function PassageText({ content, quote }: { content: string; quote: string | null }) {
  const span = findQuote(content, quote);
  if (!span) return content;
  return (
    <>
      {content.slice(0, span[0])}
      <mark className="rounded bg-label-sourced/25 px-0.5 text-foreground">{content.slice(span[0], span[1])}</mark>
      {content.slice(span[1])}
    </>
  );
}
