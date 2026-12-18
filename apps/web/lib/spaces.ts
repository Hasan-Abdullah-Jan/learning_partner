import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireOnboardedProfile } from "@/lib/auth";
import type { Database } from "@/lib/database.types";
import { createClient } from "@/lib/supabase/server";

export type Space = Database["public"]["Tables"]["spaces"]["Row"];

const uuid = z.uuid();

/**
 * Loads a Space the signed-in learner owns, or renders 404. RLS already hides other
 * learners' Spaces; the 404 avoids revealing whether an id exists.
 */
export async function requireSpace(spaceId: string, next: string) {
  const profile = await requireOnboardedProfile(next);
  if (!uuid.safeParse(spaceId).success) notFound();
  const supabase = await createClient();
  const { data: space, error } = await supabase.from("spaces").select("*").eq("id", spaceId).maybeSingle();
  if (error) throw new Error(`Could not load space: ${error.message}`);
  if (!space) notFound();
  return { profile, space, supabase };
}
