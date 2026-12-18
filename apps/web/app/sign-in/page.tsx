import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { safeRedirectPath } from "@lp/shared";
import { SetupNotice } from "@/components/setup-notice";
import { Card } from "@/components/ui/card";
import { getSupabaseEnv, isGoogleAuthEnabled } from "@/lib/env";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

const ERRORS: Record<string, string> = {
  link: "That sign-in link is invalid or has expired. Please request a new one.",
  oauth: "Google sign-in didn't work. Please try again or use an email link.",
};

export default function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-6 py-16">
      <div className="space-y-2">
        <Link href="/" className="text-sm font-medium text-primary">
          Learning Partner
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Sign in or create an account</h1>
        <p className="text-sm text-muted-foreground">No password needed.</p>
      </div>
      {getSupabaseEnv() ? (
        <Card>
          <Suspense fallback={<div className="h-48" aria-hidden />}>
            <SignInBody searchParams={searchParams} />
          </Suspense>
        </Card>
      ) : (
        <SetupNotice />
      )}
      <p className="text-xs text-muted-foreground">
        Learning Partner is for adults (18+). By continuing you agree to the terms and privacy policy.
      </p>
    </main>
  );
}

async function SignInBody({ searchParams }: { searchParams: PageProps<"/sign-in">["searchParams"] }) {
  const params = await searchParams;
  const next = safeRedirectPath(params.next);
  const errorKey = typeof params.error === "string" ? params.error : undefined;
  const error = errorKey ? ERRORS[errorKey] : undefined;
  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </p>
      )}
      <SignInForm next={next} google={isGoogleAuthEnabled()} />
    </div>
  );
}
