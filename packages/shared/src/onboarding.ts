import { z } from "zod";

/** PRD §8.6 question 3: self-reported background in the goal's topic. */
export const BACKGROUND_LEVELS = ["new", "some", "solid", "expert"] as const;
export const BACKGROUND_LABELS: Record<(typeof BACKGROUND_LEVELS)[number], string> = {
  new: "New to it",
  some: "Some background",
  solid: "Solid foundation",
  expert: "Expert",
};

/** PRD §8.6 question 4: seeds stated teaching preferences (never fixed "learning style" labels). */
export const TEACHING_PREFERENCES = ["examples_first", "big_picture_first", "question_me", "unsure"] as const;
export const TEACHING_PREFERENCE_LABELS: Record<(typeof TEACHING_PREFERENCES)[number], string> = {
  examples_first: "Give me examples first",
  big_picture_first: "Start with the big picture",
  question_me: "Question me",
  unsure: "Not sure, figure it out",
};

/** Human-readable statements stored as learner-model assertions (PRD §8.3). */
export const TEACHING_PREFERENCE_STATEMENTS: Record<
  Exclude<(typeof TEACHING_PREFERENCES)[number], "unsure">,
  string
> = {
  examples_first: "Prefers to see a worked example before the general principle.",
  big_picture_first: "Prefers to start with the big picture before details.",
  question_me: "Prefers to be taught through questions and discussion.",
};

/** Empty strings from HTML forms become undefined. */
const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : typeof v === "string" ? v.trim() : v),
    z.string().max(max).optional(),
  );

const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess((v) => (v === "" || v === null ? undefined : v), z.enum(values).optional());

/** A calendar date (YYYY-MM-DD) that is today or later in the learner's timezone is checked server-side. */
const optionalDate = z.preprocess(
  (v) => (v === "" || v === null ? undefined : v),
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date picker")
    .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "Not a valid date")
    .optional(),
);

/**
 * PRD §8.6 onboarding. Everything is skippable except the 18+ attestation (FR-AUTH-02).
 */
export const onboardingSchema = z.object({
  ageConfirmed: z.literal("on", { error: "You need to confirm you are 18 or older to use Learning Partner." }),
  goal: optionalText(2000),
  deadline: optionalDate,
  background: optionalEnum(BACKGROUND_LEVELS),
  teachingPreference: optionalEnum(TEACHING_PREFERENCES),
  companionName: optionalText(40),
  timezone: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : "UTC"),
    z.string().max(64),
  ),
});

export type OnboardingInput = z.infer<typeof onboardingSchema>;

/** Derives a short Space title from a free-text goal. */
export function spaceTitleFromGoal(goal: string): string {
  const firstLine = goal.split(/\r?\n/)[0]?.trim() ?? "";
  const clean = firstLine.replace(/\s+/g, " ").replace(/[.!?]+$/, "");
  if (clean.length === 0) return "My first Space";
  if (clean.length <= 60) return clean;
  const cut = clean.slice(0, 60);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 30 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}
