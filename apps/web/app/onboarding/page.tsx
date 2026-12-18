import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { requireUserId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { OnboardingForm } from "./onboarding-form";

export const metadata: Metadata = { title: "Welcome" };

export default function OnboardingPage() {
  return (
    <main className="mx-auto w-full max-w-xl flex-1 space-y-8 px-6 py-12">
      <div className="space-y-2">
        <p className="text-sm font-medium text-primary">Welcome to Learning Partner</p>
        <h1 className="text-3xl font-semibold tracking-tight">Let&apos;s set up your companion</h1>
        <p className="text-muted-foreground">
          A few quick questions so your companion can start in the right place. Skip anything you like.
        </p>
      </div>
      <Suspense fallback={<div className="h-96" aria-hidden />}>
        <OnboardingGate />
      </Suspense>
    </main>
  );
}

/** Sends learners who already finished onboarding straight to Today. */
async function OnboardingGate() {
  const userId = await requireUserId("/onboarding");
  const supabase = await createClient();
  const { data: profile } = await supabase.from("profiles").select("onboarded_at").eq("user_id", userId).single();
  if (profile?.onboarded_at) redirect("/today");
  return <OnboardingForm />;
}
