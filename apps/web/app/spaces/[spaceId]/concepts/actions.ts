"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { IMPORTANCE_VALUE, conceptEditSchema } from "@lp/shared";
import { requireUserId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const uuid = z.uuid();

export type ConceptResult = { ok: true } | { ok: false; message: string };

export interface ConceptEditState {
  status: "idle" | "error" | "saved";
  message?: string;
  fieldErrors?: Partial<Record<string, string>>;
}

const FAILED: ConceptResult = {
  ok: false,
  message: "That didn't work. Please try again.",
};

/** FR-MAST-10: accept proposed concepts so they join the Space's map. */
export async function acceptConcepts(spaceId: string, conceptIds: string[] | "all"): Promise<ConceptResult> {
  await requireUserId();
  if (!uuid.safeParse(spaceId).success) return FAILED;
  const supabase = await createClient();
  let query = supabase
    .from("concepts")
    .update({ status: "accepted" })
    .eq("space_id", spaceId)
    .eq("status", "proposed")
    .is("merged_into", null);
  if (conceptIds !== "all") {
    if (!conceptIds.every((id) => uuid.safeParse(id).success)) return FAILED;
    query = query.in("id", conceptIds);
  }
  const { error } = await query;
  if (error) return FAILED;
  refresh();
  return { ok: true };
}

export async function editConcept(
  conceptId: string,
  _prev: ConceptEditState,
  formData: FormData,
): Promise<ConceptEditState> {
  await requireUserId();
  const parsed = conceptEditSchema.safeParse({
    name: formData.get("name") ?? "",
    definition: formData.get("definition") ?? undefined,
    importance: formData.get("importance") ?? "supporting",
    examCritical: formData.get("examCritical"),
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
    return { status: "error", fieldErrors };
  }
  if (!uuid.safeParse(conceptId).success) return { status: "error", message: "Concept not found." };
  const { name, definition, importance, examCritical } = parsed.data;
  const supabase = await createClient();
  // Editing a concept is a decision about it, so it is accepted too.
  const { error } = await supabase
    .from("concepts")
    .update({
      name,
      definition: definition ?? null,
      importance: IMPORTANCE_VALUE[importance],
      exam_critical: examCritical,
      status: "accepted",
    })
    .eq("id", conceptId);
  if (error) {
    return {
      status: "error",
      message:
        error.code === "23505"
          ? "Another concept in this Space already has that name."
          : "We couldn't save this concept.",
    };
  }
  refresh();
  return { status: "saved" };
}

/** FR-MAST-10: the learner adds a concept the suggestions missed (or when AI is unavailable). */
export async function addConcept(
  spaceId: string,
  _prev: ConceptEditState,
  formData: FormData,
): Promise<ConceptEditState> {
  const userId = await requireUserId();
  const parsed = conceptEditSchema.safeParse({
    name: formData.get("name") ?? "",
    definition: formData.get("definition") ?? undefined,
    importance: formData.get("importance") ?? "supporting",
    examCritical: formData.get("examCritical"),
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
    return { status: "error", fieldErrors };
  }
  if (!uuid.safeParse(spaceId).success) return { status: "error", message: "This Space doesn't exist." };
  const { name, definition, importance, examCritical } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.from("concepts").insert({
    user_id: userId,
    space_id: spaceId,
    name,
    definition: definition ?? null,
    importance: IMPORTANCE_VALUE[importance],
    exam_critical: examCritical,
    status: "accepted",
  });
  if (error) return { status: "error", message: "We couldn't add this concept." };
  refresh();
  return { status: "saved" };
}

/** Quick toggle for exam-critical concepts (FR-SPACE-04 / FR-MAST-10). */
export async function setExamCritical(conceptId: string, examCritical: boolean): Promise<ConceptResult> {
  await requireUserId();
  if (!uuid.safeParse(conceptId).success) return FAILED;
  const supabase = await createClient();
  const { error } = await supabase.from("concepts").update({ exam_critical: examCritical }).eq("id", conceptId);
  if (error) return FAILED;
  refresh();
  return { ok: true };
}

export async function deleteConcepts(conceptIds: string[]): Promise<ConceptResult> {
  await requireUserId();
  if (conceptIds.length === 0 || !conceptIds.every((id) => uuid.safeParse(id).success)) return FAILED;
  const supabase = await createClient();
  const { error } = await supabase.from("concepts").delete().in("id", conceptIds);
  if (error) return FAILED;
  refresh();
  return { ok: true };
}

/** Merges duplicates into one concept; their history moves with them (merge_concepts). */
export async function mergeConcepts(targetId: string, mergeIds: string[]): Promise<ConceptResult> {
  await requireUserId();
  const ids = mergeIds.filter((id) => id !== targetId);
  if (!uuid.safeParse(targetId).success || ids.length === 0 || !ids.every((id) => uuid.safeParse(id).success)) {
    return { ok: false, message: "Pick at least two concepts to merge." };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("merge_concepts", {
    p_target: targetId,
    p_merge: ids,
  });
  if (error) return { ok: false, message: "These concepts couldn't be merged." };
  refresh();
  return { ok: true };
}
