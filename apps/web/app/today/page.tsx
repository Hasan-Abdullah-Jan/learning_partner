import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { calendarDaysUntil } from "@lp/shared";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { requireOnboardedProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Today" };

/** PRD §12.3. Days 1–5 skeleton: Spaces list and an honest "what's next" while features land. */
export default function TodayPage() {
  return (
    <div className="mx-auto w-full max-w-4xl flex-1 px-6 py-10">
      <header className="mb-8 flex items-center justify-between gap-4">
        <Link href="/today" className="text-sm font-medium text-primary">
          Learning Partner
        </Link>
        <form action="/auth/sign-out" method="post">
          <Button type="submit" variant="ghost" size="sm">
            Sign out
          </Button>
        </form>
      </header>
      <Suspense fallback={<TodaySkeleton />}>
        <TodayContent />
      </Suspense>
    </div>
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
          Soon you&apos;ll be able to add your notes and papers to a Space, ask questions with cited answers, and
          practise with checks and reviews. Your recommendations will appear here.
        </CardDescription>
      </Card>

      <section aria-labelledby="spaces-heading" className="space-y-4">
        <h2 id="spaces-heading" className="text-lg font-semibold">
          Your Spaces
        </h2>
        <ul className="grid gap-4 sm:grid-cols-2">
          {spaces.map((space) => {
            const days = space.deadline ? calendarDaysUntil(new Date(space.deadline), profile.timezone) : null;
            return (
              <li key={space.id}>
                <Card className="h-full space-y-2">
                  <CardTitle className="text-base">{space.title}</CardTitle>
                  {space.is_general ? (
                    <CardDescription>Quick questions that don&apos;t belong to a specific goal.</CardDescription>
                  ) : (
                    space.goal &&
                    !space.goal.startsWith(space.title.replace(/…$/, "")) && (
                      <CardDescription className="line-clamp-2">{space.goal}</CardDescription>
                    )
                  )}
                  {days !== null && (
                    <p className="text-sm font-medium">
                      {days > 1 ? `Deadline in ${days} days` : days === 1 ? "Deadline tomorrow" : days === 0 ? "Deadline today" : "Deadline passed"}
                    </p>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}
