import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { calendarDate, type LearningIntent } from "@lp/shared";
import { PageShell } from "@/components/app-header";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { requireSpace } from "@/lib/spaces";
import { setSpaceArchived, updateSpace } from "../../actions";
import { SpaceForm } from "../../space-form";
import { ArchiveButton, DeleteSpaceForm } from "./danger-zone";

export const metadata: Metadata = { title: "Space settings" };

export default function SpaceSettingsPage({ params }: PageProps<"/spaces/[spaceId]/settings">) {
  return (
    <PageShell>
      <Suspense fallback={<div aria-busy="true" className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <Settings params={params} />
      </Suspense>
    </PageShell>
  );
}

async function Settings({ params }: { params: PageProps<"/spaces/[spaceId]/settings">["params"] }) {
  const { spaceId } = await params;
  const { profile, space } = await requireSpace(spaceId, `/spaces/${spaceId}/settings`);
  const update = updateSpace.bind(null, space.id);

  return (
    <main className="mx-auto max-w-2xl space-y-6">
      <div className="space-y-2">
        <Link href={`/spaces/${space.id}`} className="text-sm text-primary hover:underline">
          ← {space.title}
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
      </div>

      <Card>
        <SpaceForm
          action={update}
          submitLabel="Save changes"
          isGeneral={space.is_general}
          defaults={{
            title: space.title,
            goal: space.goal,
            deadline: space.deadline ? calendarDate(new Date(space.deadline), profile.timezone) : null,
            defaultIntent: space.default_intent as LearningIntent | null,
            memoryEnabled: space.memory_enabled,
          }}
        />
      </Card>

      {!space.is_general && (
        <Card className="space-y-6 border-destructive/30">
          <div className="space-y-2">
            <CardTitle className="text-base">{space.archived_at ? "Archived" : "Archive"}</CardTitle>
            <CardDescription>
              {space.archived_at
                ? "This Space is hidden from Today. Restore it to bring it back."
                : "Hide this Space from Today without losing anything. You can restore it later."}
            </CardDescription>
            <ArchiveButton
              archived={Boolean(space.archived_at)}
              action={setSpaceArchived.bind(null, space.id, !space.archived_at)}
            />
          </div>
          <div className="space-y-2 border-t border-border pt-6">
            <CardTitle className="text-base">Delete this Space</CardTitle>
            <CardDescription>
              Permanently deletes the Space with its sources, concepts, sessions and progress. This can&apos;t be
              undone.
            </CardDescription>
            <DeleteSpaceForm spaceId={space.id} title={space.title} />
          </div>
        </Card>
      )}
    </main>
  );
}
