"use server";

import { redirect } from "next/navigation";
import {
  BACKGROUND_LABELS,
  TEACHING_PREFERENCE_STATEMENTS,
  isValidTimeZone,
  onboardingSchema,
  spaceTitleFromGoal,
  zonedWallTimeToUtc,
} from "@lp/shared";
import type { Json } from "@/lib/database.types";
import { requireUserId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type OnboardingState = {
  errors?: Partial<Record<"ageConfirmed" | "goal" | "deadline" | "companionName" | "form", string>>;
};

/** FR-AUTH-02, FR-AUTH-03: save onboarding answers in one transaction, then go to Today. */
export async function completeOnboarding(_prev: OnboardingState, formData: FormData): Promise<OnboardingState> {
  await requireUserId("/onboarding");

  const parsed = onboardingSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const errors: OnboardingState["errors"] = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (field === "ageConfirmed" || field === "goal" || field === "deadline" || field === "companionName") {
        errors[field] ??= issue.message;
      }
    }
    if (Object.keys(errors).length === 0) errors.form = "Please check your answers and try again.";
    return { errors };
  }

  const input = parsed.data;
  const timezone = isValidTimeZone(input.timezone) ? input.timezone : "UTC";

  if (input.deadline && !input.goal) {
    return { errors: { goal: "Add a goal so we know what the deadline is for." } };
  }

  // An exam or deadline date means "by the end of that day" in the learner's timezone.
  const deadline = input.deadline ? zonedWallTimeToUtc(input.deadline, "23:59", timezone) : undefined;
  if (deadline && deadline.getTime() < Date.now()) {
    return { errors: { deadline: "That date has already passed." } };
  }

  const spaceTitle = input.goal ? spaceTitleFromGoal(input.goal) : undefined;
  const assertions: Json[] = [];
  if (input.goal) {
    assertions.push({
      layer: "goals",
      key: "goal.primary",
      statement: input.goal,
      confidence: 1,
      source: "onboarding",
      space_scoped: true,
    });
  }
  if (input.background && spaceTitle) {
    assertions.push({
      layer: "knowledge",
      key: "background.self_reported",
      statement: `Describes their background for "${spaceTitle}" as: ${BACKGROUND_LABELS[input.background]}.`,
      // Self-reports are a starting point; the Mastery Engine replaces them with evidence (PRD §9).
      confidence: 0.6,
      source: "onboarding",
      space_scoped: true,
    });
  }
  if (input.teachingPreference && input.teachingPreference !== "unsure") {
    assertions.push({
      layer: "behaviour",
      key: "preference.teaching_approach",
      statement: TEACHING_PREFERENCE_STATEMENTS[input.teachingPreference],
      // Stated preferences outrank observed ones (PRD §8.3).
      confidence: 0.9,
      source: "stated_by_learner",
    });
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("complete_onboarding", {
    p_timezone: timezone,
    p_companion_name: input.companionName ?? null,
    p_goal: input.goal ?? null,
    p_space_title: spaceTitle ?? null,
    p_deadline: deadline?.toISOString() ?? null,
    p_assertions: assertions,
  });

  if (error && error.message !== "Onboarding already completed") {
    console.error("complete_onboarding failed", { code: error.code });
    return { errors: { form: "We couldn't save your answers. Please try again." } };
  }

  redirect("/today");
}
