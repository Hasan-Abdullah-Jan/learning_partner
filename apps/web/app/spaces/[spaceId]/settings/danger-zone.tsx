"use client";

import { useActionState, useTransition } from "react";
import { FieldError } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { deleteSpace } from "../../actions";

export function ArchiveButton({ archived, action }: { archived: boolean; action: () => Promise<void> }) {
  const [pending, start] = useTransition();
  return (
    <Button variant="outline" disabled={pending} onClick={() => start(() => action())}>
      {pending ? "Saving…" : archived ? "Restore Space" : "Archive Space"}
    </Button>
  );
}

export function DeleteSpaceForm({ spaceId, title }: { spaceId: string; title: string }) {
  const [state, formAction, pending] = useActionState(deleteSpace.bind(null, spaceId), { status: "idle" });
  return (
    <form action={formAction} className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="confirm">
          Type <span className="font-semibold">{title}</span> to confirm
        </Label>
        <Input
          id="confirm"
          name="confirm"
          autoComplete="off"
          aria-describedby={state.message ? "delete-error" : undefined}
        />
        <FieldError id="delete-error" message={state.message} />
      </div>
      <Button
        type="submit"
        variant="outline"
        disabled={pending}
        className="border-destructive text-destructive hover:bg-destructive/10"
      >
        {pending ? "Deleting…" : "Delete permanently"}
      </Button>
    </form>
  );
}
