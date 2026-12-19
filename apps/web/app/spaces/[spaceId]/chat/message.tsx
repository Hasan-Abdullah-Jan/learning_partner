"use client";

import type { PartialSegment, Segment } from "@lp/ai";
import { AlertTriangle, Check, Copy, Flag, Layers, Pencil, RefreshCw, Shuffle, StickyNote } from "lucide-react";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { LABELS, firstQuote } from "@/lib/companion/labels";
import type { EvidenceTarget, MessageView } from "@/lib/companion/view";
import { cn } from "@/lib/utils";
import { reportWrong, saveNote, type WrongReason } from "./actions";
import { Markdown } from "./markdown";

const STAGES = {
  retrieving: "Searching your sources…",
  writing: "Writing…",
  checking: "Checking citations…",
  verifying: "Verifying claims against your sources…",
} as const;

export function UserMessage({
  message,
  canEdit,
  onEdit,
}: {
  message: MessageView;
  canEdit: boolean;
  onEdit: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  if (editing) {
    return (
      <form
        className="ml-auto w-full max-w-[85%] space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          setEditing(false);
          onEdit(draft.trim());
        }}
      >
        <label htmlFor={`edit-${message.id}`} className="sr-only">
          Edit your message
        </label>
        <textarea
          id={`edit-${message.id}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          className="w-full rounded-xl border border-border bg-card p-3 text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          autoFocus
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
            Cancel
          </Button>
          <Button type="submit" size="sm">
            Send edited message
          </Button>
        </div>
      </form>
    );
  }
  return (
    <div className="group ml-auto flex max-w-[85%] flex-col items-end gap-1">
      <div
        className={cn(
          "whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary/10 px-4 py-2.5 text-[15px]",
          message.status === "unsent" && "opacity-60",
        )}
      >
        {message.content}
      </div>
      {message.status === "unsent" && <p className="text-xs text-destructive">Not sent</p>}
      {canEdit && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs text-muted-foreground"
          onClick={() => {
            setDraft(message.content);
            setEditing(true);
          }}
        >
          <Pencil aria-hidden /> Edit
        </Button>
      )}
    </div>
  );
}

export function CompanionMessage({
  message,
  spaceId,
  isLast,
  busy,
  onEvidence,
  onRegenerate,
  onExplainDifferently,
}: {
  message: MessageView;
  spaceId: string;
  isLast: boolean;
  busy: boolean;
  onEvidence: (target: EvidenceTarget) => void;
  onRegenerate: () => void;
  onExplainDifferently: () => void;
}) {
  const streaming = message.status === "streaming";
  const segments: Array<Segment | PartialSegment> = message.segments ?? message.partial ?? [];
  const devModel = message.model?.startsWith("local/");

  return (
    <article aria-label="Companion reply" aria-busy={streaming} className="space-y-3">
      {segments.length === 0 && streaming && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <span className="size-2 animate-pulse rounded-full bg-primary" aria-hidden />
          {STAGES[message.stage ?? "retrieving"]}
        </p>
      )}

      <div className="space-y-2">
        {segments.map((segment, i) => (
          <SegmentBlock
            key={i}
            segment={segment}
            streaming={streaming && !message.segments}
            onCitation={(c) =>
              onEvidence({
                kind: "passage",
                chunkId: c.chunkId,
                sourceId: c.sourceId,
                quote: firstQuote(segment.text),
                n: c.n,
              })
            }
          />
        ))}
      </div>

      {message.status === "error" && (
        <div role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <div className="space-y-2">
            <p>{message.error}</p>
            {isLast && !busy && (
              <Button size="sm" variant="outline" onClick={onRegenerate}>
                <RefreshCw aria-hidden /> Try again
              </Button>
            )}
          </div>
        </div>
      )}

      {streaming && segments.length > 0 && (
        <p className="text-xs text-muted-foreground" role="status">
          {STAGES[message.stage ?? "writing"]}
        </p>
      )}

      {!streaming && message.status !== "error" && (
        <>
          <MessageMeta message={message} devModel={Boolean(devModel)} />
          <MessageActions
            message={message}
            spaceId={spaceId}
            isLast={isLast}
            busy={busy}
            onEvidence={onEvidence}
            onRegenerate={onRegenerate}
            onExplainDifferently={onExplainDifferently}
          />
        </>
      )}
    </article>
  );
}

function SegmentBlock({
  segment,
  streaming,
  onCitation,
}: {
  segment: Segment | PartialSegment;
  streaming: boolean;
  onCitation: (c: Segment["citations"][number]) => void;
}) {
  const label = segment.label ? LABELS[segment.label] : null;
  const resolved = "verification" in segment ? segment : null;
  return (
    <section
      className={cn("border-l-[3px] py-0.5 pl-3", label ? label.border : "border-border")}
      aria-label={label?.name ?? "Reply"}
      data-label={segment.label ?? "pending"}
    >
      {label && (
        <p
          className={cn(
            "mb-1 flex flex-wrap items-center gap-x-2 text-[11px] font-semibold uppercase tracking-wide",
            label.text,
          )}
        >
          {label.name}
          {resolved?.verification === "yes" && (
            <span className="inline-flex items-center gap-0.5 font-normal normal-case tracking-normal text-muted-foreground">
              <Check className="size-3" aria-hidden /> checked against the passage
            </span>
          )}
          {resolved?.verification === "pending" && (
            <span className="font-normal normal-case tracking-normal text-muted-foreground">checking…</span>
          )}
          {resolved?.verification === "unavailable" && (
            <span className="font-normal normal-case tracking-normal text-muted-foreground">not verified</span>
          )}
        </p>
      )}
      <Markdown text={segment.text} streaming={streaming} />
      {resolved && resolved.citations.length > 0 && (
        <p className="mt-1 flex flex-wrap gap-1">
          {resolved.citations.map((c) => (
            <button
              key={`${c.ref}-${c.n}`}
              type="button"
              onClick={() => onCitation(c)}
              className="rounded-md border border-border bg-card px-1.5 text-xs font-medium tabular-nums text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Show source passage ${c.n}`}
            >
              [{c.n}]
            </button>
          ))}
        </p>
      )}
      {segment.note && <p className="mt-1 text-xs italic text-muted-foreground">{segment.note}</p>}
    </section>
  );
}

function MessageMeta({ message, devModel }: { message: MessageView; devModel: boolean }) {
  const items: string[] = [];
  if (message.status === "stopped") items.push("Stopped: this reply is incomplete and was not verified.");
  if (message.verification === "unavailable" && message.status !== "stopped")
    items.push("The Citation Verifier was unavailable, so claims are marked not verified.");
  if (message.degraded) items.push("A lighter model answered: you're close to today's AI allowance.");
  if (!devModel && items.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {devModel && (
        <span className="rounded-full border border-dashed border-label-inferred px-2 py-0.5 text-label-inferred">
          Development stand-in, not a real AI answer
        </span>
      )}
      {items.map((t) => (
        <span key={t}>{t}</span>
      ))}
    </div>
  );
}

const WRONG_REASONS: Array<{ value: WrongReason; label: string }> = [
  { value: "incorrect", label: "It's factually wrong" },
  { value: "not_in_sources", label: "My sources don't say this" },
  { value: "bad_citation", label: "A citation points to the wrong passage" },
  { value: "unclear", label: "It's confusing or unhelpful" },
  { value: "other", label: "Something else" },
];

function MessageActions({
  message,
  spaceId,
  isLast,
  busy,
  onEvidence,
  onRegenerate,
  onExplainDifferently,
}: {
  message: MessageView;
  spaceId: string;
  isLast: boolean;
  busy: boolean;
  onEvidence: (target: EvidenceTarget) => void;
  onRegenerate: () => void;
  onExplainDifferently: () => void;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [pending, startTransition] = useTransition();
  const text = message.segments?.map((s) => s.text).join("\n\n") ?? message.content;

  return (
    <div className="space-y-2">
      <div className="-ml-2 flex flex-wrap items-center gap-0.5">
        <ActionButton
          icon={<Copy aria-hidden />}
          label="Copy"
          onClick={() =>
            navigator.clipboard.writeText(text).then(
              () => setStatus("Copied."),
              () => setStatus("Couldn't copy."),
            )
          }
        />
        <ActionButton
          icon={<StickyNote aria-hidden />}
          label="Save as note"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const r = await saveNote(spaceId, message.id);
              setStatus(r.ok ? "Saved to your notes." : r.message);
            })
          }
        />
        {message.passages.length > 0 && (
          <ActionButton
            icon={<Layers aria-hidden />}
            label="Show evidence"
            onClick={() => onEvidence({ kind: "message", messageId: message.id })}
          />
        )}
        {isLast && !busy && (
          <>
            <ActionButton icon={<Shuffle aria-hidden />} label="Explain differently" onClick={onExplainDifferently} />
            <ActionButton icon={<RefreshCw aria-hidden />} label="Regenerate" onClick={onRegenerate} />
          </>
        )}
        <ActionButton icon={<Flag aria-hidden />} label="This is wrong" onClick={() => setReporting((r) => !r)} />
      </div>
      <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
        {status}
      </p>
      {reporting && (
        <form
          className="space-y-2 rounded-xl border border-border bg-card p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            startTransition(async () => {
              const r = await reportWrong(
                message.id,
                data.get("reason") as WrongReason,
                String(data.get("note") ?? ""),
              );
              setStatus(r.ok ? "Thanks: this reply is in the review queue." : r.message);
              if (r.ok) setReporting(false);
            });
          }}
        >
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">What&apos;s wrong?</legend>
            {WRONG_REASONS.map((r, i) => (
              <label key={r.value} className="flex items-center gap-2 text-sm">
                <input type="radio" name="reason" value={r.value} defaultChecked={i === 0} />
                {r.label}
              </label>
            ))}
          </fieldset>
          <label className="block space-y-1 text-sm">
            <span>Anything else? (optional)</span>
            <textarea
              name="note"
              rows={2}
              maxLength={2000}
              className="w-full rounded-lg border border-border bg-background p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setReporting(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={pending}>
              Send report
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function ActionButton({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-8 px-2 text-xs text-muted-foreground"
      onClick={onClick}
      disabled={disabled}
    >
      {icon}
      {label}
    </Button>
  );
}
