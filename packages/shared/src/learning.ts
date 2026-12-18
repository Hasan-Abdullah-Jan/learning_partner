import { z } from "zod";

/** PRD §7.5: the Learning Intent dial. */
export const LEARNING_INTENTS = ["answer", "understand", "master"] as const;
export const learningIntentSchema = z.enum(LEARNING_INTENTS);
export type LearningIntent = z.infer<typeof learningIntentSchema>;

export const LEARNING_INTENT_LABELS: Record<LearningIntent, string> = {
  answer: "Just answer",
  understand: "Help me understand",
  master: "Make me master it",
};

export const DEFAULT_LEARNING_INTENT: LearningIntent = "understand";
