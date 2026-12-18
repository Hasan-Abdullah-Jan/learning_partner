import type { Metadata } from "next";
import { PageShell } from "@/components/app-header";
import { Card } from "@/components/ui/card";
import { createSpace } from "../actions";
import { SpaceForm } from "../space-form";

export const metadata: Metadata = { title: "New Space" };

export default function NewSpacePage() {
  return (
    <PageShell>
      <main className="mx-auto max-w-2xl space-y-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">New Space</h1>
          <p className="text-muted-foreground">
            A Space holds one goal: a course, an exam, a research question or a skill.
          </p>
        </div>
        <Card>
          <SpaceForm action={createSpace} submitLabel="Create Space" />
        </Card>
      </main>
    </PageShell>
  );
}
