import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/database.types";

export type Profile = Database["public"]["Tables"]["profiles"]["Row"];

/**
 * Data Access Layer for the current user. Verifies the session's JWT on every call
 * (getClaims validates the signature), so pages never trust the proxy alone.
 */
export async function getCurrentUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  return data.claims.sub;
}

export async function requireUserId(next?: string): Promise<string> {
  const userId = await getCurrentUserId();
  if (!userId) redirect(next ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in");
  return userId;
}

/** Returns the signed-in learner's profile, sending them to sign-in or onboarding as needed. */
export async function requireOnboardedProfile(next: string): Promise<Profile> {
  const userId = await requireUserId(next);
  const supabase = await createClient();
  const { data: profile, error } = await supabase.from("profiles").select("*").eq("user_id", userId).single();
  if (error) throw new Error(`Could not load profile: ${error.message}`);
  if (!profile.onboarded_at) redirect("/onboarding");
  return profile;
}
