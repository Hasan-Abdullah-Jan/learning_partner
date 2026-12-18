"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { safeRedirectPath } from "@lp/shared";
import { createClient } from "@/lib/supabase/server";
import { isGoogleAuthEnabled } from "@/lib/env";
import { getSiteUrl } from "@/lib/site-url";

export type MagicLinkState =
  | { status: "idle" }
  | { status: "sent"; email: string }
  | { status: "error"; message: string };

const emailSchema = z.email({ error: "Enter a valid email address." }).max(254);

/** FR-AUTH-01: email magic link. Always reports "sent" for valid input to avoid revealing which emails exist. */
export async function sendMagicLink(_prev: MagicLinkState, formData: FormData): Promise<MagicLinkState> {
  const parsed = emailSchema.safeParse(String(formData.get("email") ?? "").trim().toLowerCase());
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Invalid email." };

  const next = safeRedirectPath(formData.get("next"));
  const callback = new URL("/auth/callback", await getSiteUrl());
  callback.searchParams.set("next", next);

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data,
    options: { emailRedirectTo: callback.toString(), shouldCreateUser: true },
  });

  if (error) {
    if (error.status === 429) {
      return { status: "error", message: "Too many sign-in emails. Please wait a minute and try again." };
    }
    console.error("signInWithOtp failed", { status: error.status, code: error.code });
    return { status: "error", message: "We couldn't send the sign-in email. Please try again." };
  }
  return { status: "sent", email: parsed.data };
}

/** FR-AUTH-01: Google OAuth. Requires the Google provider to be enabled in Supabase (docs/SETUP.md). */
export async function signInWithGoogle(formData: FormData) {
  if (!isGoogleAuthEnabled()) redirect("/sign-in?error=oauth");
  const next = safeRedirectPath(formData.get("next"));
  const callback = new URL("/auth/callback", await getSiteUrl());
  callback.searchParams.set("next", next);

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: callback.toString() },
  });
  if (error || !data.url) {
    console.error("signInWithOAuth failed", { status: error?.status, code: error?.code });
    redirect("/sign-in?error=oauth");
  }
  redirect(data.url);
}
