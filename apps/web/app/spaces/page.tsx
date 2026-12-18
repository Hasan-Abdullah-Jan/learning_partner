import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { calendarDaysUntil, deadlineLabel } from "@lp/shared";
import { PageShell } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { requireOnboardedProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Spaces" };

export default function SpacesPage() {
  return (
    <PageShell>
      <main className="space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-3xl font-semibold tracking-tight">Spaces</h1>
          <Button asChild>
            <Link href="/spaces/new">New Space</Link>
          </Button>
        </div>
        <Suspense fallback={<div aria-busy="true" className="h-40 animate-pulse rounded-xl bg-muted" />}>
          <SpacesList />
        </Suspense>
      </main>
    </PageShell>
  );
}

async function SpacesList() {
  const profile = await requireOnboardedProfile("/spaces");
  const supabase = await createClient();
  const { data: spaces, error } = await supabase
    .from("spaces")
    .select("id, title, goal, deadline, is_general, archived_at, sources(count)")
    .order("is_general", { ascending: true })
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Could not load spaces: ${error.message}`);

  const active = spaces.filter((s) => !s.archived_at);
  const archived = spaces.filter((s) => s.archived_at);

  const card = (space: (typeof spaces)[number]) => {
    const days = space.deadline ? calendarDaysUntil(new Date(space.deadline), profile.timezone) : null;
    const sourceCount = space.sources[0]?.count ?? 0;
    return (
      <li key={space.id}>
        <Link
          href={`/spaces/${space.id}`}
          className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Card className="h-full space-y-2 transition-colors hover:border-primary/40">
            <CardTitle className="text-base">{space.title}</CardTitle>
            {space.is_general ? (
              <CardDescription>Quick questions that don&apos;t belong to a specific goal.</CardDescription>
            ) : (
              space.goal && <CardDescription className="line-clamp-2">{space.goal}</CardDescription>
            )}
            <p className="text-sm text-muted-foreground">
              {sourceCount === 1 ? "1 source" : `${sourceCount} sources`}
              {days !== null && <span className="font-medium text-foreground"> · {deadlineLabel(days)}</span>}
            </p>
          </Card>
        </Link>
      </li>
    );
  };

  return (
    <>
      <ul className="grid gap-4 sm:grid-cols-2">{active.map(card)}</ul>
      {archived.length > 0 && (
        <details className="space-y-4">
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground">
            Archived ({archived.length})
          </summary>
          <ul className="mt-4 grid gap-4 opacity-80 sm:grid-cols-2">{archived.map(card)}</ul>
        </details>
      )}
    </>
  );
}
