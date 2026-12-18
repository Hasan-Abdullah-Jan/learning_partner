import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { calendarDaysUntil, deadlineLabel } from "@lp/shared";
import { PageShell } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { requireOnboardedProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Today" };

/** PRD §12.3. Early skeleton: Spaces list and an honest "what's next" while features land. */
export default function TodayPage() {
  return (
    <PageShell>
      <Suspense fallback={<TodaySkeleton />}>
        <TodayContent />
      </Suspense>
    </PageShell>
  );
}

function TodaySkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-4">
      <div className="h-9 w-64 animate-pulse rounded-lg bg-muted" />
      <div className="h-28 animate-pulse rounded-xl bg-muted" />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="h-32 animate-pulse rounded-xl bg-muted" />
        <div className="h-32 animate-pulse rounded-xl bg-muted" />
      </div>
    </div>
  );
}

async function TodayContent() {
  const profile = await requireOnboardedProfile("/today");
  const supabase = await createClient();
  const { data: spaces, error } = await supabase
    .from("spaces")
    .select("id, title, goal, deadline, is_general")
    .is("archived_at", null)
    .order("is_general", { ascending: true })
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Could not load spaces: ${error.message}`);

  const companion = profile.companion_name ?? "Your companion";

  return (
    <main className="space-y-10">
      <section className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Today</h1>
        <p className="text-muted-foreground">{companion} is getting ready.</p>
      </section>

      <Card>
        <CardTitle>What&apos;s coming next</CardTitle>
        <CardDescription className="mt-2">
          Add your notes and papers to a Space and check the key concepts found in them. Asking questions with cited
          answers, practice and reviews come next; your recommendations will appear here.
        </CardDescription>
      </Card>

      <section aria-labelledby="spaces-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="spaces-heading" className="text-lg font-semibold">
            Your Spaces
          </h2>
          <Button asChild variant="outline" size="sm">
            <Link href="/spaces/new">New Space</Link>
          </Button>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2">
          {spaces.map((space) => {
            const days = space.deadline ? calendarDaysUntil(new Date(space.deadline), profile.timezone) : null;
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
                      space.goal &&
                      !space.goal.startsWith(space.title.replace(/…$/, "")) && (
                        <CardDescription className="line-clamp-2">{space.goal}</CardDescription>
                      )
                    )}
                    {days !== null && <p className="text-sm font-medium">{deadlineLabel(days)}</p>}
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}
