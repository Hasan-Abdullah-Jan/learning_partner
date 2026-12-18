"use client";

import Link from "next/link";
import { useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import { importanceLevel } from "@lp/shared";
import { ChoiceGroup, FieldError } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  acceptConcepts,
  addConcept,
  deleteConcepts,
  editConcept,
  mergeConcepts,
  setExamCritical,
  type ConceptEditState,
  type ConceptResult,
} from "./concepts/actions";

export interface ConceptView {
  id: string;
  name: string;
  definition: string | null;
  importance: number;
  examCritical: boolean;
  status: "proposed" | "accepted";
  citationQuote: string | null;
  sourceId: string | null;
  sourceTitle: string | null;
  chunkId: string | null;
  prerequisites: string[];
}

/**
 * FR-SRC-10 / FR-MAST-10: the learner checks the concepts proposed from their sources.
 * Every proposal shows the exact passage it came from, so they can judge it quickly.
 */
export function ConceptReview({ spaceId, concepts }: { spaceId: string; concepts: ConceptView[] }) {
  const [picked, setSelected] = useState<string[]>([]);
  const [mergeTarget, setMergeTarget] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Ignore selections for concepts that no longer exist (after a merge or delete).
  const selected = picked.filter((id) => concepts.some((c) => c.id === id));

  const proposed = concepts.filter((c) => c.status === "proposed");
  const run = (fn: () => Promise<ConceptResult>, after?: () => void) =>
    start(async () => {
      const result = await fn();
      setMessage(result.ok ? null : result.message);
      if (result.ok) after?.();
    });

  if (concepts.length === 0) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          When a source finishes processing, the key concepts it covers will appear here for you to check.
        </p>
        <AddConceptForm spaceId={spaceId} />
      </div>
    );
  }

  const toggle = (id: string) =>
    setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const selectedConcepts = concepts.filter((c) => selected.includes(c.id));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {proposed.length > 0
            ? `${proposed.length} suggested ${proposed.length === 1 ? "concept" : "concepts"} to check. Accept the ones that matter, fix or remove the rest.`
            : "All concepts reviewed."}
        </p>
        {proposed.length > 0 && (
          <Button size="sm" disabled={pending} onClick={() => run(() => acceptConcepts(spaceId, "all"))}>
            Accept all suggestions
          </Button>
        )}
      </div>

      {selected.length > 0 && (
        <div
          role="region"
          aria-label="Selected concepts"
          className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3 text-sm shadow-sm"
        >
          <span className="font-medium">{selected.length} selected</span>
          {selected.length >= 2 && (
            <>
              <label className="flex items-center gap-2">
                <span>Merge into</span>
                <select
                  value={mergeTarget}
                  onChange={(e) => setMergeTarget(e.target.value)}
                  className="h-9 rounded-lg border border-border bg-background px-2"
                >
                  <option value="">Choose…</option>
                  {selectedConcepts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                size="sm"
                disabled={pending || !mergeTarget || !selected.includes(mergeTarget)}
                onClick={() =>
                  run(
                    () => mergeConcepts(mergeTarget, selected),
                    () => {
                      setSelected([]);
                      setMergeTarget("");
                    },
                  )
                }
              >
                Merge
              </Button>
            </>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            disabled={pending}
            onClick={() => {
              if (window.confirm(`Remove ${selected.length} ${selected.length === 1 ? "concept" : "concepts"}?`)) {
                run(
                  () => deleteConcepts(selected),
                  () => setSelected([]),
                );
              }
            }}
          >
            Remove
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
            Clear
          </Button>
        </div>
      )}

      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}

      <ul className="space-y-3">
        {concepts.map((concept) => (
          <ConceptItem
            key={concept.id}
            spaceId={spaceId}
            concept={concept}
            selected={selected.includes(concept.id)}
            onToggle={() => toggle(concept.id)}
          />
        ))}
      </ul>
      <AddConceptForm spaceId={spaceId} />
    </div>
  );
}

function AddConceptForm({ spaceId }: { spaceId: string }) {
  const [state, action, pending] = useActionState<ConceptEditState, FormData>(addConcept.bind(null, spaceId), {
    status: "idle",
  });
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.status === "saved") formRef.current?.reset();
  }, [state]);
  return (
    <details className="rounded-xl border border-border px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium">Add a concept</summary>
      <form ref={formRef} action={action} className="mt-4 space-y-3">
        <div className="space-y-2">
          <Label htmlFor={`${id}-name`}>Name</Label>
          <Input id={`${id}-name`} name="name" maxLength={200} aria-describedby={`${id}-name-error`} />
          <FieldError id={`${id}-name-error`} message={state.fieldErrors?.name} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-definition`}>Definition (optional)</Label>
          <Textarea id={`${id}-definition`} name="definition" rows={2} maxLength={2000} />
        </div>
        <ChoiceGroup
          name="importance"
          legend="Importance"
          options={["core", "supporting"] as const}
          labels={{ core: "Core idea", supporting: "Supporting detail" }}
          defaultValue="supporting"
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="examCritical" className="size-4 accent-primary" />
          Exam-critical
        </label>
        <FieldError id={`${id}-error`} message={state.message} />
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Adding…" : "Add concept"}
        </Button>
      </form>
    </details>
  );
}

function ConceptItem({
  spaceId,
  concept,
  selected,
  onToggle,
}: {
  spaceId: string;
  concept: ConceptView;
  selected: boolean;
  onToggle: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const level = importanceLevel(concept.importance);
  const passageHref =
    concept.sourceId &&
    `/spaces/${spaceId}/sources/${concept.sourceId}${concept.chunkId ? `#chunk-${concept.chunkId}` : ""}`;

  const run = (fn: () => Promise<ConceptResult>) =>
    start(async () => {
      const result = await fn();
      setError(result.ok ? null : result.message);
    });

  return (
    <li
      className={`rounded-xl border p-4 ${concept.status === "proposed" ? "border-dashed border-primary/40" : "border-border"}`}
    >
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggle}
          aria-label={`Select ${concept.name}`}
          className="mt-1 size-4 accent-primary"
        />
        <div className="min-w-0 flex-1 space-y-2">
          {editing ? (
            <ConceptEditForm concept={concept} onDone={() => setEditing(false)} />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">{concept.name}</h3>
                {concept.status === "proposed" && (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                    Suggested
                  </span>
                )}
                <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                  {level === "core" ? "Core" : "Supporting"}
                </span>
                {concept.examCritical && (
                  <span className="rounded-full border border-destructive/40 px-2 py-0.5 text-xs font-medium text-destructive">
                    Exam-critical
                  </span>
                )}
              </div>
              {concept.definition && <p className="text-sm">{concept.definition}</p>}
              {concept.citationQuote && (
                <blockquote className="border-l-2 border-primary/40 pl-3 text-sm text-muted-foreground">
                  “{concept.citationQuote}”
                  {passageHref && (
                    <>
                      {" "}
                      <Link href={passageHref} className="whitespace-nowrap text-primary hover:underline">
                        {concept.sourceTitle ?? "Source"} →
                      </Link>
                    </>
                  )}
                </blockquote>
              )}
              {concept.prerequisites.length > 0 && (
                <p className="text-xs text-muted-foreground">Builds on: {concept.prerequisites.join(", ")}</p>
              )}
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap gap-1">
                {concept.status === "proposed" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => run(() => acceptConcepts(spaceId, [concept.id]))}
                  >
                    Accept
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  aria-pressed={concept.examCritical}
                  onClick={() => run(() => setExamCritical(concept.id, !concept.examCritical))}
                >
                  {concept.examCritical ? "Not exam-critical" : "Mark exam-critical"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  disabled={pending}
                  onClick={() => run(() => deleteConcepts([concept.id]))}
                >
                  Remove
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function ConceptEditForm({ concept, onDone }: { concept: ConceptView; onDone: () => void }) {
  const [state, action, pending] = useActionState<ConceptEditState, FormData>(editConcept.bind(null, concept.id), {
    status: "idle",
  });
  const id = useId();
  useEffect(() => {
    if (state.status === "saved") onDone();
  }, [state, onDone]);
  return (
    <form action={action} className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          name="name"
          defaultValue={concept.name}
          maxLength={200}
          aria-describedby={`${id}-name-error`}
        />
        <FieldError id={`${id}-name-error`} message={state.fieldErrors?.name} />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-definition`}>Definition</Label>
        <Textarea
          id={`${id}-definition`}
          name="definition"
          defaultValue={concept.definition ?? ""}
          rows={3}
          maxLength={2000}
        />
      </div>
      <ChoiceGroup
        name="importance"
        legend="Importance"
        options={["core", "supporting"] as const}
        labels={{ core: "Core idea", supporting: "Supporting detail" }}
        defaultValue={importanceLevel(concept.importance)}
      />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="examCritical"
          defaultChecked={concept.examCritical}
          className="size-4 accent-primary"
        />
        Exam-critical
      </label>
      <FieldError id={`${id}-error`} message={state.message} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
