"use server";

import { revalidatePath, refresh } from "next/cache";
import { redirect } from "next/navigation";
import { calendarDate, spaceInputSchema, zonedWallTimeToUtc } from "@lp/shared";
import { requireOnboardedProfile } from "@/lib/auth";
import { requireSpace } from "@/lib/spaces";
import { createClient } from "@/lib/supabase/server";

export interface SpaceFormState {
  status: "idle" | "error" | "saved";
  message?: string;
  fieldErrors?: Partial<Record<string, string>>;
}

function parseSpaceForm(formData: FormData) {
  const parsed = spaceInputSchema.safeParse({
    title: formData.get("title") ?? "",
    goal: formData.get("goal") ?? undefined,
    deadline: formData.get("deadline") ?? undefined,
    defaultIntent: formData.get("defaultIntent") ?? undefined,
    memoryEnabled: formData.get("memoryEnabled"),
  });
  if (parsed.success) return { data: parsed.data };
  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
  return { error: { status: "error", fieldErrors } satisfies SpaceFormState };
}

/** Deadline = end of that day in the learner's time zone (same rule as onboarding). */
function deadlineFor(date: string | undefined, timezone: string) {
  return date ? zonedWallTimeToUtc(date, "23:59", timezone) : null;
}

/** FR-SPACE-01/02: create a Space with an optional goal and deadline. */
export async function createSpace(_prev: SpaceFormState, formData: FormData): Promise<SpaceFormState> {
  const profile = await requireOnboardedProfile("/spaces/new");
  const parsed = parseSpaceForm(formData);
  if ("error" in parsed) return parsed.error!;
  const input = parsed.data;
  const deadline = deadlineFor(input.deadline, profile.timezone);
  if (deadline && deadline.getTime() < Date.now()) {
    return {
      status: "error",
      fieldErrors: { deadline: "Choose today or a later date." },
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("spaces")
    .insert({
      user_id: profile.user_id,
      title: input.title,
      goal: input.goal ?? null,
      deadline: deadline?.toISOString() ?? null,
      default_intent: input.defaultIntent ?? null,
      memory_enabled: input.memoryEnabled,
    })
    .select("id")
    .single();
  if (error) {
    console.error("create space failed", { code: error.code });
    return {
      status: "error",
      message: "We couldn't create the Space. Please try again.",
    };
  }
  revalidatePath("/today");
  revalidatePath("/spaces");
  redirect(`/spaces/${data.id}`);
}

/** FR-SPACE-01/02/04: edit a Space. The General Space keeps its name, goal and deadline. */
export async function updateSpace(spaceId: string, _prev: SpaceFormState, formData: FormData): Promise<SpaceFormState> {
  const { profile, space, supabase } = await requireSpace(spaceId, `/spaces/${spaceId}/settings`);
  if (space.is_general) formData.set("title", space.title);
  const parsed = parseSpaceForm(formData);
  if ("error" in parsed) return parsed.error!;
  const input = parsed.data;

  const deadline = space.is_general ? null : deadlineFor(input.deadline, profile.timezone);
  const unchanged = space.deadline && input.deadline === calendarDate(new Date(space.deadline), profile.timezone);
  if (deadline && !unchanged && deadline.getTime() < Date.now()) {
    return {
      status: "error",
      fieldErrors: { deadline: "Choose today or a later date." },
    };
  }

  const { error } = await supabase
    .from("spaces")
    .update({
      title: input.title,
      goal: space.is_general ? null : (input.goal ?? null),
      deadline: unchanged ? space.deadline : (deadline?.toISOString() ?? null),
      default_intent: input.defaultIntent ?? null,
      memory_enabled: input.memoryEnabled,
    })
    .eq("id", space.id);
  if (error) {
    console.error("update space failed", { code: error.code });
    return {
      status: "error",
      message: "We couldn't save your changes. Please try again.",
    };
  }
  revalidatePath("/today");
  revalidatePath("/spaces");
  refresh();
  return { status: "saved", message: "Saved." };
}

/** FR-SPACE-01: archived Spaces are hidden from Today but keep everything. */
export async function setSpaceArchived(spaceId: string, archived: boolean): Promise<void> {
  const { space, supabase } = await requireSpace(spaceId, `/spaces/${spaceId}/settings`);
  if (space.is_general) return;
  const { error } = await supabase
    .from("spaces")
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", space.id);
  if (error) throw new Error("Could not update the Space");
  revalidatePath("/today");
  revalidatePath("/spaces");
  refresh();
}

export interface DeleteState {
  status: "idle" | "error";
  message?: string;
}

/**
 * FR-SPACE-01: delete needs the learner to type the Space's name. Removes the stored
 * files first, then the Space (sources, chunks, concepts and sessions cascade).
 */
export async function deleteSpace(spaceId: string, _prev: DeleteState, formData: FormData): Promise<DeleteState> {
  const { space, supabase } = await requireSpace(spaceId, `/spaces/${spaceId}/settings`);
  if (space.is_general) return { status: "error", message: "The General Space can't be deleted." };
  if (String(formData.get("confirm") ?? "").trim() !== space.title.trim()) {
    return {
      status: "error",
      message: "Type the Space's name exactly to confirm.",
    };
  }

  const { data: sources } = await supabase.from("sources").select("storage_path").eq("space_id", space.id);
  const paths = (sources ?? []).map((s) => s.storage_path).filter((p): p is string => Boolean(p));
  if (paths.length) {
    const { error: storageError } = await supabase.storage.from("sources").remove(paths);
    if (storageError) {
      console.error("delete space: storage cleanup failed", {
        message: storageError.message,
      });
      return {
        status: "error",
        message: "We couldn't remove the Space's files. Please try again.",
      };
    }
  }
  const { error } = await supabase.from("spaces").delete().eq("id", space.id);
  if (error) {
    console.error("delete space failed", { code: error.code });
    return {
      status: "error",
      message: "We couldn't delete the Space. Please try again.",
    };
  }
  revalidatePath("/today");
  revalidatePath("/spaces");
  redirect("/spaces");
}
