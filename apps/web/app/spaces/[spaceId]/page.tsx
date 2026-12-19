import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LEARNING_INTENT_LABELS, calendarDaysUntil, deadlineLabel, type LearningIntent } from "@lp/shared";
import { PageShell } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { requireSpace } from "@/lib/spaces";
import { ConceptReview, type ConceptView } from "./concept-review";
import { SourcesPanel } from "./sources-panel";

export const metadata: Metadata = { title: "Space" };

/** FR-SPACE-05: the Space overview — goal, deadline, sources, concepts and (soon) progress. */
export default function SpacePage({ params }: PageProps<"/spaces/[spaceId]">) {
  return (
    <PageShell>
      <Suspense fallback={<SpaceSkeleton />}>
        <SpaceOverview params={params} />
      </Suspense>
    </PageShell>
  );
}

function SpaceSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-6">
      <div className="h-9 w-72 animate-pulse rounded-lg bg-muted" />
      <div className="h-48 animate-pulse rounded-xl bg-muted" />
      <div className="h-64 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}

async function SpaceOverview({ params }: { params: PageProps<"/spaces/[spaceId]">["params"] }) {
  const { spaceId } = await params;
  const { profile, space, supabase } = await requireSpace(spaceId, `/spaces/${spaceId}`);

  const [sourcesResult, conceptsResult, sessionsResult] = await Promise.all([
    supabase
      .from("sources")
      .select("id, title, kind, status, stage, error, size_bytes, page_count, chunk_count, concepts_status, created_at")
      .eq("space_id", space.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("concepts")
      .select(
        "id, name, definition, importance, exam_critical, status, citation_quote, source_id, definition_chunk_id, source:sources(title)",
      )
      .eq("space_id", space.id)
      .is("merged_into", null)
      .order("importance", { ascending: false })
      .order("name"),
    supabase
      .from("sessions")
      .select("id, title, last_message_at")
      .eq("space_id", space.id)
      .order("last_message_at", { ascending: false })
      .limit(5),
  ]);
  if (sourcesResult.error) throw new Error(`Could not load sources: ${sourcesResult.error.message}`);
  if (conceptsResult.error) throw new Error(`Could not load concepts: ${conceptsResult.error.message}`);
  const concepts = conceptsResult.data;

  const ids = concepts.map((c) => c.id);
  const { data: edges, error: edgeError } = ids.length
    ? await supabase.from("concept_edges").select("from_concept, to_concept").in("to_concept", ids)
    : { data: [], error: null };
  if (edgeError) throw new Error(`Could not load concept links: ${edgeError.message}`);
  const names = new Map(concepts.map((c) => [c.id, c.name]));

  const conceptViews: ConceptView[] = concepts
    .map((c) => ({
      id: c.id,
      name: c.name,
      definition: c.definition,
      importance: c.importance,
      examCritical: c.exam_critical,
      status: c.status === "proposed" ? ("proposed" as const) : ("accepted" as const),
      citationQuote: c.citation_quote,
      sourceId: c.source_id,
      sourceTitle: c.source?.title ?? null,
      chunkId: c.definition_chunk_id,
      prerequisites: edges
        .filter((e) => e.to_concept === c.id && names.has(e.from_concept))
        .map((e) => names.get(e.from_concept)!),
    }))
    .sort((a, b) => Number(b.status === "proposed") - Number(a.status === "proposed"));

  const days = space.deadline ? calendarDaysUntil(new Date(space.deadline), profile.timezone) : null;
  const intent = (space.default_intent ?? profile.default_intent) as LearningIntent | null;
  const accepted = conceptViews.filter((c) => c.status === "accepted").length;

  return (
    <main className="space-y-8">
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <Link href="/spaces" className="text-sm text-primary hover:underline">
              ← Spaces
            </Link>
            <h1 className="text-3xl font-semibold tracking-tight">{space.title}</h1>
          </div>
          <div className="flex gap-2">
            <Button asChild size="sm">
              <Link href={`/spaces/${space.id}/chat`}>Ask the companion</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/spaces/${space.id}/settings`}>Settings</Link>
            </Button>
          </div>
        </div>
        {space.archived_at && (
          <p className="rounded-lg bg-muted px-3 py-2 text-sm">
            This Space is archived. Restore it in Settings to see it on Today.
          </p>
        )}
        {space.goal && !space.is_general && <p className="max-w-prose text-muted-foreground">{space.goal}</p>}
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {days !== null && <span className="font-medium">{deadlineLabel(days)}</span>}
          {intent && <span className="text-muted-foreground">Default mode: {LEARNING_INTENT_LABELS[intent]}</span>}
          <span className="text-muted-foreground">Memory {space.memory_enabled ? "on" : "off"}</span>
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-labelledby="concepts-heading" className="order-2 space-y-4 lg:order-1">
          <h2 id="concepts-heading" className="text-lg font-semibold">
            Concepts
            {accepted > 0 && (
              <span className="ml-2 text-sm font-normal text-muted-foreground">{accepted} in your map</span>
            )}
          </h2>
          <ConceptReview spaceId={space.id} concepts={conceptViews} />
        </section>

        <div className="order-1 space-y-6 lg:order-2">
          <section aria-labelledby="sources-heading" className="space-y-4">
            <h2 id="sources-heading" className="text-lg font-semibold">
              Sources
            </h2>
            <SourcesPanel spaceId={space.id} initialSources={sourcesResult.data} />
          </section>

          <Card className="space-y-2">
            <CardTitle className="text-base">Progress</CardTitle>
            <CardDescription>
              Your mastery map appears once you start practising. Concepts you accept here are what you&apos;ll be
              checked on.
            </CardDescription>
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Recent sessions</CardTitle>
              <Button asChild variant="outline" size="sm">
                <Link href={`/spaces/${space.id}/chat`}>Start a session</Link>
              </Button>
            </div>
            {sessionsResult.data?.length ? (
              <ul className="space-y-1">
                {sessionsResult.data.map((s) => (
                  <li key={s.id}>
                    <Link
                      href={`/spaces/${space.id}/chat?s=${s.id}`}
                      className="flex items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-muted"
                    >
                      <span className="truncate">{s.title || "Untitled session"}</span>
                      <time dateTime={s.last_message_at} className="shrink-0 text-xs text-muted-foreground">
                        {new Date(s.last_message_at).toLocaleDateString("en-GB", {
                          day: "numeric",
                          month: "short",
                          timeZone: profile.timezone,
                        })}
                      </time>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <CardDescription>
                No sessions yet. Ask a question about your sources: every answer cites the passages it comes from.
              </CardDescription>
            )}
          </Card>
        </div>
      </div>
    </main>
  );
}
