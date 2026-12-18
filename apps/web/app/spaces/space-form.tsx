"use client";

import { useActionState } from "react";
import { LEARNING_INTENT_LABELS, LEARNING_INTENTS, type LearningIntent } from "@lp/shared";
import { ChoiceGroup, FieldError } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SpaceFormState } from "./actions";

export interface SpaceFormDefaults {
  title?: string;
  goal?: string | null;
  /** YYYY-MM-DD in the learner's time zone. */
  deadline?: string | null;
  defaultIntent?: LearningIntent | null;
  memoryEnabled?: boolean;
}

/** Create and edit form for a Space (FR-SPACE-01/02/04). */
export function SpaceForm({
  action,
  defaults = {},
  submitLabel,
  isGeneral = false,
}: {
  action: (state: SpaceFormState, formData: FormData) => Promise<SpaceFormState>;
  defaults?: SpaceFormDefaults;
  submitLabel: string;
  isGeneral?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {
    status: "idle",
  });
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-6" noValidate>
      {!isGeneral && (
        <>
          <div className="space-y-2">
            <Label htmlFor="title">Name</Label>
            <Input
              id="title"
              name="title"
              required
              maxLength={120}
              defaultValue={defaults.title}
              placeholder="e.g. Organic Chemistry exam"
              aria-invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? "title-error" : undefined}
            />
            <FieldError id="title-error" message={errors.title} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="goal">Goal (optional)</Label>
            <Textarea
              id="goal"
              name="goal"
              maxLength={2000}
              defaultValue={defaults.goal ?? ""}
              placeholder="What do you want to be able to do?"
              aria-invalid={Boolean(errors.goal)}
              aria-describedby={errors.goal ? "goal-error" : undefined}
            />
            <FieldError id="goal-error" message={errors.goal} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="deadline">Deadline (optional)</Label>
            <Input
              id="deadline"
              name="deadline"
              type="date"
              className="w-auto"
              defaultValue={defaults.deadline ?? ""}
              aria-invalid={Boolean(errors.deadline)}
              aria-describedby={errors.deadline ? "deadline-error" : "deadline-hint"}
            />
            <p id="deadline-hint" className="text-sm text-muted-foreground">
              An exam or due date. Plans and reviews will fit around it.
            </p>
            <FieldError id="deadline-error" message={errors.deadline} />
          </div>
        </>
      )}

      <ChoiceGroup
        name="defaultIntent"
        legend="How should your companion help by default here?"
        options={LEARNING_INTENTS}
        labels={LEARNING_INTENT_LABELS}
        defaultValue={defaults.defaultIntent ?? null}
        columns={3}
      />
      <FieldError id="intent-error" message={errors.defaultIntent} />

      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          name="memoryEnabled"
          defaultChecked={defaults.memoryEnabled ?? true}
          className="mt-1 accent-[var(--primary)]"
        />
        <span>
          <span className="font-medium">Remember what we do in this Space</span>
          <span className="block text-muted-foreground">
            Your companion keeps notes from sessions here to pick up where you left off. You can review and delete them
            at any time.
          </span>
        </span>
      </label>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        {state.message && (
          <p
            role="status"
            className={state.status === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
          >
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
