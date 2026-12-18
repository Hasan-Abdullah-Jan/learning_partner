import { z } from "zod";
import { learningIntentSchema } from "./learning";

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** FR-SPACE-01/02/04: the editable fields of a Space. Form values arrive as strings. */
export const spaceInputSchema = z.object({
  title: z.string().trim().min(1, "Give your Space a name.").max(120, "Keep the name under 120 characters."),
  goal: z.preprocess(blankToUndefined, z.string().trim().max(2000, "Keep the goal under 2,000 characters.").optional()),
  deadline: z.preprocess(
    blankToUndefined,
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date.")
      .optional(),
  ),
  defaultIntent: z.preprocess(blankToUndefined, learningIntentSchema.optional()),
  memoryEnabled: z.preprocess((v) => v === "on" || v === true, z.boolean()),
});
export type SpaceInput = z.infer<typeof spaceInputSchema>;

/** FR-MAST-10: learner edits to a concept. */
export const conceptEditSchema = z.object({
  name: z.string().trim().min(1, "A concept needs a name.").max(200),
  definition: z.preprocess(blankToUndefined, z.string().trim().max(2000).optional()),
  importance: z.enum(["core", "supporting"]),
  examCritical: z.preprocess((v) => v === "on" || v === true, z.boolean()),
});

/** Importance is stored 0..1; the learner sees two plain levels. */
export function importanceLevel(importance: number): "core" | "supporting" {
  return importance >= 0.6 ? "core" : "supporting";
}
export const IMPORTANCE_VALUE = { core: 0.8, supporting: 0.4 } as const;

/** Countdown text for a deadline, from calendarDaysUntil. */
export function deadlineLabel(days: number): string {
  if (days > 1) return `Deadline in ${days} days`;
  if (days === 1) return "Deadline tomorrow";
  if (days === 0) return "Deadline today";
  return "Deadline passed";
}
