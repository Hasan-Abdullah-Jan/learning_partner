"use client";

import { ExternalLink, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { findQuote, passageHref } from "@/lib/companion/labels";
import type { EvidenceTarget, MessageView } from "@/lib/companion/view";
import { getPassage, type PassageView } from "./actions";

function pages(start: number | null, end: number | null) {
  if (!start) return null;
  return end && end !== start ? `pp. ${start}–${end}` : `p. ${start}`;
}

/**
 * The evidence panel (FR-SRC-09, FR-EVID-01): the cited passage with the quoted words marked,
 * or every passage a reply was given. A side column on wide screens, a sheet on phones.
 */
export function EvidencePanel({
  target,
  spaceId,
  messages,
  onSelect,
  onClose,
}: {
  target: EvidenceTarget;
  spaceId: string;
  messages: MessageView[];
  onSelect: (target: EvidenceTarget) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <div className="fixed inset-0 z-30 bg-foreground/20 lg:hidden" onClick={onClose} aria-hidden />
      <aside
        aria-label="Evidence"
        className="fixed inset-x-0 bottom-0 z-40 max-h-[75vh] overflow-y-auto rounded-t-2xl border border-border bg-card p-4 shadow-lg lg:sticky lg:top-6 lg:z-auto lg:max-h-[calc(100vh-3rem)] lg:rounded-2xl lg:shadow-none"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            {target.kind === "passage" ? "Source passage" : "Evidence for this reply"}
          </h2>
          <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={onClose} aria-label="Close evidence">
            <X aria-hidden />
          </Button>
        </div>
        {target.kind === "passage" ? (
          <PassageDetail key={`${target.chunkId}-${target.quote}`} target={target} spaceId={spaceId} />
        ) : (
          <MessageEvidence message={messages.find((m) => m.id === target.messageId)} onSelect={onSelect} />
        )}
      </aside>
    </>
  );
}

function PassageDetail({ target, spaceId }: { target: Extract<EvidenceTarget, { kind: "passage" }>; spaceId: string }) {
  const [passage, setPassage] = useState<PassageView | null | "loading">("loading");
  useEffect(() => {
    let cancelled = false;
    getPassage(target.chunkId).then(
      (p) => !cancelled && setPassage(p),
      () => !cancelled && setPassage(null),
    );
    return () => {
      cancelled = true;
    };
  }, [target.chunkId]);

  if (passage === "loading") return <div aria-busy="true" className="h-40 animate-pulse rounded-lg bg-muted" />;
  if (!passage)
    return (
      <p className="text-sm text-muted-foreground">
        This passage is no longer available. Its source may have been deleted or re-processed.
      </p>
    );

  const span = findQuote(passage.content, target.quote);
  const where = [
    passage.headingPath.join(" › "),
    pages(passage.pageStart, passage.pageEnd),
    `passage ${passage.ordinal + 1}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="space-y-3">
      <div>
        <p className="font-medium">
          {target.n !== undefined && <span className="mr-1 tabular-nums text-primary">[{target.n}]</span>}
          {passage.sourceTitle}
        </p>
        <p className="text-xs text-muted-foreground">{where}</p>
      </div>
      <blockquote className="whitespace-pre-wrap border-l-2 border-label-sourced pl-3 text-[14px] leading-relaxed">
        {span ? (
          <>
            {passage.content.slice(0, span[0])}
            <mark className="rounded bg-label-sourced/25 px-0.5 text-foreground">
              {passage.content.slice(span[0], span[1])}
            </mark>
            {passage.content.slice(span[1])}
          </>
        ) : (
          passage.content
        )}
      </blockquote>
      {target.quote && !span && (
        <p className="text-xs text-muted-foreground">The quoted words aren&apos;t in this passage word for word.</p>
      )}
      <Button asChild variant="outline" size="sm">
        <Link href={passageHref(spaceId, passage.sourceId, passage.chunkId, span ? target.quote : null)}>
          <ExternalLink aria-hidden /> Open in source
        </Link>
      </Button>
    </div>
  );
}

function MessageEvidence({ message, onSelect }: { message?: MessageView; onSelect: (t: EvidenceTarget) => void }) {
  if (!message) return null;
  const cited = new Map<string, number>();
  for (const s of message.segments ?? []) for (const c of s.citations) cited.set(c.chunkId, c.n);
  const passages = [...message.passages].sort((a, b) => (cited.get(a.chunkId) ?? 99) - (cited.get(b.chunkId) ?? 99));
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        The companion was given {passages.length} {passages.length === 1 ? "passage" : "passages"} from your sources and
        cited {cited.size}.
      </p>
      <ul className="space-y-1">
        {passages.map((p) => {
          const n = cited.get(p.chunkId);
          return (
            <li key={p.chunkId}>
              <button
                type="button"
                className="w-full rounded-lg px-2 py-1.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onSelect({ kind: "passage", chunkId: p.chunkId, sourceId: p.sourceId, quote: null, n })}
              >
                <span className="block font-medium">
                  {n !== undefined ? <span className="mr-1 tabular-nums text-primary">[{n}]</span> : null}
                  {p.sourceTitle}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {[
                    p.headingPath.join(" › "),
                    pages(p.pageStart, p.pageEnd),
                    n === undefined ? "retrieved, not cited" : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
