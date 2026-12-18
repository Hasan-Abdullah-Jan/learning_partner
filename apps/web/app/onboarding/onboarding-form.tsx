"use client";

import { useActionState } from "react";
import { BACKGROUND_LABELS, BACKGROUND_LEVELS, TEACHING_PREFERENCES, TEACHING_PREFERENCE_LABELS } from "@lp/shared";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { completeOnboarding, type OnboardingState } from "./actions";

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}

function ChoiceGroup<T extends string>({
  name,
  legend,
  options,
  labels,
}: {
  name: string;
  legend: string;
  options: readonly T[];
  labels: Record<T, string>;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((value) => (
          <label
            key={value}
            className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
          >
            <input type="radio" name={name} value={value} className="accent-[var(--primary)]" />
            {labels[value]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** PRD §8.6: ≤ 90 seconds, everything skippable except the 18+ confirmation. */
export function OnboardingForm() {
  const [state, action, pending] = useActionState<OnboardingState, FormData>(completeOnboarding, {});
  const errors = state.errors ?? {};

  // The browser's timezone is read at submit time; the server validates it and falls back to UTC.
  const submit = (formData: FormData) => {
    formData.set("timezone", Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    action(formData);
  };

  return (
    <form action={submit} className="space-y-8" noValidate>

      <div className="space-y-2">
        <Label htmlFor="goal">What do you want to achieve right now?</Label>
        <Textarea
          id="goal"
          name="goal"
          maxLength={2000}
          placeholder="e.g. Pass my Econometrics II exam, or understand Bayesian inference properly"
          aria-invalid={Boolean(errors.goal)}
          aria-describedby={errors.goal ? "goal-error" : "goal-hint"}
        />
        <p id="goal-hint" className="text-xs text-muted-foreground">
          This becomes your first Space. You can add more later.
        </p>
        <FieldError id="goal-error" message={errors.goal} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="deadline">Is there a deadline? (optional)</Label>
        <Input
          id="deadline"
          name="deadline"
          type="date"
          className="w-auto"
          aria-invalid={Boolean(errors.deadline)}
          aria-describedby={errors.deadline ? "deadline-error" : undefined}
        />
        <FieldError id="deadline-error" message={errors.deadline} />
      </div>

      <ChoiceGroup
        name="background"
        legend="Your background in this topic (optional)"
        options={BACKGROUND_LEVELS}
        labels={BACKGROUND_LABELS}
      />

      <ChoiceGroup
        name="teachingPreference"
        legend="How do you like to be taught? (optional)"
        options={TEACHING_PREFERENCES}
        labels={TEACHING_PREFERENCE_LABELS}
      />

      <div className="space-y-2">
        <Label htmlFor="companionName">Name your companion (optional)</Label>
        <Input
          id="companionName"
          name="companionName"
          maxLength={40}
          className="sm:max-w-xs"
          placeholder="Leave blank for now"
          aria-invalid={Boolean(errors.companionName)}
          aria-describedby={errors.companionName ? "companionName-error" : undefined}
        />
        <FieldError id="companionName-error" message={errors.companionName} />
      </div>

      <div className="space-y-2 rounded-lg border border-border p-4">
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            name="ageConfirmed"
            className="mt-0.5 size-4 accent-[var(--primary)]"
            aria-invalid={Boolean(errors.ageConfirmed)}
            aria-describedby={errors.ageConfirmed ? "age-error" : undefined}
          />
          <span>
            I confirm I am <strong>18 or older</strong>. (Required)
          </span>
        </label>
        <FieldError id="age-error" message={errors.ageConfirmed} />
      </div>

      <FieldError id="form-error" message={errors.form} />

      <Button type="submit" size="lg" disabled={pending}>
        {pending ? "Setting up…" : "Continue"}
      </Button>
    </form>
  );
}
