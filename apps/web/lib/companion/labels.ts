import type { SegmentLabel } from "@lp/ai";

/** How each claim label is named and explained to the learner (PRD §11.2, FR-EVID-02). */
export const LABELS: Record<
  SegmentLabel,
  { name: string; description: string; border: string; text: string; dot: string }
> = {
  sourced: {
    name: "From your sources",
    description: "Stated in a passage of your sources, which is cited.",
    border: "border-label-sourced",
    text: "text-label-sourced",
    dot: "bg-label-sourced",
  },
  corroborated: {
    name: "In several sources",
    description: "Stated in two or more of your sources, all cited.",
    border: "border-label-corroborated",
    text: "text-label-corroborated",
    dot: "bg-label-corroborated",
  },
  inferred: {
    name: "Inference",
    description: "A reasoned step from your sources, not stated in them directly.",
    border: "border-label-inferred",
    text: "text-label-inferred",
    dot: "bg-label-inferred",
  },
  background: {
    name: "General knowledge",
    description: "From general knowledge, not your sources. Check it against your course if it matters.",
    border: "border-label-background",
    text: "text-label-background",
    dot: "bg-label-background",
  },
  uncertain: {
    name: "Uncertain",
    description: "Not well supported. The note says why.",
    border: "border-label-uncertain",
    text: "text-label-uncertain",
    dot: "bg-label-uncertain",
  },
};

const QUOTE = /“([^”]{3,}?)”|"([^"\n]{3,}?)"/;

/** The first quotation of four or more words in a segment, to highlight in the source. */
export function firstQuote(text: string): string | null {
  const m = QUOTE.exec(text);
  const quote = (m?.[1] ?? m?.[2] ?? "").trim();
  return quote.split(/\s+/).length >= 4 ? quote : null;
}

/** Link to a passage in the Source Reader, optionally with a quotation to mark. */
export function passageHref(spaceId: string, sourceId: string, chunkId: string, quote?: string | null): string {
  const q = quote ? `&q=${encodeURIComponent(quote.slice(0, 300))}` : "";
  return `/spaces/${spaceId}/sources/${sourceId}?chunk=${chunkId}${q}#chunk-${chunkId}`;
}

/**
 * Where a quotation sits in a passage, ignoring case, spacing, and quote and dash styles.
 * With "…" in the quotation, the first piece is located. Null when it isn't there.
 */
export function findQuote(content: string, quote: string | null | undefined): [number, number] | null {
  const piece = quote
    ?.split(/\s*(?:…|\.\.\.)\s*/)
    .find((p) => p.trim().split(/\s+/).length >= 3)
    ?.trim();
  if (!piece) return null;
  const pattern = piece
    .split(/\s+/)
    .map((word) =>
      word
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/['‘’‚‛]/g, "['‘’‚‛]")
        .replace(/["“”„‟]/g, '["“”„‟]')
        .replace(/[-‐‑‒–—―−]/g, "[-‐‑‒–—―−]"),
    )
    .join("\\s+");
  const match = new RegExp(pattern, "i").exec(content);
  return match ? [match.index, match.index + match[0].length] : null;
}
