import { z } from "zod";
import type { Passage } from "./context";
import type { PartialSegment, RawSegment, ResolvedCitation, Segment, SegmentLabel } from "./segments";

/** Reasons a check changed a segment. Logged and shown in the evidence view. */
export const FLAGS = {
  unknownCitation: "unknown_citation", // cited an id that was not in this turn's passages (fabricated reference)
  noValidCitation: "no_valid_citation", // labelled sourced/corroborated with nothing valid to cite
  singleSource: "single_source", // labelled corroborated with only one source
  quoteNotFound: "quote_not_found", // quoted text did not match any passage; turned into a paraphrase
  verifierPartial: "verifier_partial",
  verifierUnsupported: "verifier_unsupported",
} as const;

const GROUNDED: SegmentLabel[] = ["sourced", "corroborated"];

/**
 * FR-EVID-01, 07 and §11.3: resolves citation ids to real passages, removes any id that was
 * not given this turn, enforces the corroboration rule and checks quotations against the
 * passages. Deterministic and instant, so it runs before the message is first shown as final.
 */
export function checkSegments(raw: RawSegment[], passages: Passage[]): { segments: Segment[]; unknownRefs: string[] } {
  const byRef = new Map(passages.map((p) => [p.ref, p]));
  const numbers = new Map<string, number>();
  const unknownRefs: string[] = [];

  const segments = raw.map((seg): Segment => {
    const flags: string[] = [];
    let label = seg.label;
    let note = seg.note;

    const citations: ResolvedCitation[] = [];
    for (const ref of new Set(seg.citations.map((c) => c.trim().replace(/^\[|\]$/g, "")))) {
      const passage = byRef.get(ref);
      if (!passage) {
        unknownRefs.push(ref);
        if (!flags.includes(FLAGS.unknownCitation)) flags.push(FLAGS.unknownCitation);
        continue;
      }
      if (!numbers.has(passage.chunkId)) numbers.set(passage.chunkId, numbers.size + 1);
      citations.push({ ref, n: numbers.get(passage.chunkId)!, chunkId: passage.chunkId, sourceId: passage.sourceId });
    }

    if (label === "background" && citations.length > 0) {
      // Background is by definition not from the learner's sources.
      label = "inferred";
    }
    if (GROUNDED.includes(label) && citations.length === 0) {
      label = "uncertain";
      note = "No passage from your sources was cited for this.";
      flags.push(FLAGS.noValidCitation);
    }
    if (label === "corroborated" && new Set(citations.map((c) => c.sourceId)).size < 2) {
      label = "sourced";
      flags.push(FLAGS.singleSource);
    }

    const quoteCheck = checkQuotes(seg.text, citations.length ? citations.map((c) => byRef.get(c.ref)!) : passages);
    let text = seg.text;
    if (quoteCheck.unmatched.length) {
      text = quoteCheck.text;
      flags.push(FLAGS.quoteNotFound);
      note = joinNotes(note, "Quotation marks removed: the exact wording was not found in your sources.");
    }

    const result: Segment = {
      text,
      label,
      citations,
      note,
      verification: GROUNDED.includes(label) ? "pending" : null,
    };
    if (label !== seg.label) result.originalLabel = seg.label;
    if (flags.length) result.flags = flags;
    return result;
  });

  return { segments, unknownRefs };
}

const QUOTE_PATTERN = /“([^”]{3,}?)”|"([^"\n]{3,}?)"/g;
const MIN_QUOTE_WORDS = 4;

/**
 * Exact-quote verification (FR-EVID-07). A quotation of four or more words must appear in
 * the passages (ignoring case, whitespace, quote and dash styles; "…" may join pieces).
 * Unmatched quotations lose their quotation marks, so they read as paraphrase.
 */
export function checkQuotes(text: string, passages: Array<{ content: string }>): { text: string; unmatched: string[] } {
  const haystack = normalise(passages.map((p) => p.content).join("\n"));
  const unmatched: string[] = [];
  const out = text.replace(QUOTE_PATTERN, (whole, curly: string | undefined, straight: string | undefined) => {
    const quote = (curly ?? straight ?? "").trim();
    if (quote.split(/\s+/).length < MIN_QUOTE_WORDS) return whole;
    const pieces = quote
      .split(/\s*(?:…|\.\.\.)\s*/)
      .map((p) => normalise(p).replace(/^[\s.,;:]+|[\s.,;:]+$/g, ""))
      .filter((p) => p.length > 0);
    if (pieces.length > 0 && pieces.every((p) => haystack.includes(p))) return whole;
    unmatched.push(quote);
    return quote;
  });
  return { text: out, unmatched };
}

export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function joinNotes(a: string | null, b: string): string {
  return a ? `${a} ${b}` : b;
}

/** Citation Verifier output (PRD §18.7 verifyCitations). */
export const verifierOutputSchema = z.object({
  results: z.array(
    z.object({
      claim: z.number().int().describe("The claim number as given."),
      supported: z.enum(["yes", "partial", "no"]),
      reason: z.string().describe("Empty for yes; otherwise what is missing or contradicted."),
    }),
  ),
});
export type VerifierOutput = z.infer<typeof verifierOutputSchema>;

/** The claims that need checking, with their cited passages, numbered for the verifier. */
export function verifierInput(segments: Segment[], passages: Passage[]): { prompt: string; claims: number[] } {
  const byChunk = new Map(passages.map((p) => [p.chunkId, p]));
  const claims: number[] = [];
  const parts: string[] = [];
  segments.forEach((s, i) => {
    if (s.verification !== "pending") return;
    claims.push(i);
    const cited = s.citations
      .map((c) => byChunk.get(c.chunkId))
      .filter((p): p is Passage => Boolean(p))
      .map((p) => `<passage id="${p.ref}">\n${p.content}\n</passage>`)
      .join("\n");
    parts.push(`<claim number="${i + 1}">\n${s.text}\n</claim>\n<cited_passages>\n${cited}\n</cited_passages>`);
  });
  return { prompt: parts.join("\n\n"), claims };
}

/**
 * Applies verifier results: partly supported claims become inferred, unsupported ones
 * uncertain, each with the verifier's reason. Claims the verifier skipped stay unverified.
 */
export function applyVerification(segments: Segment[], output: VerifierOutput | null): Segment[] {
  const byClaim = new Map((output?.results ?? []).map((r) => [r.claim - 1, r]));
  return segments.map((s, i) => {
    if (s.verification !== "pending") return s;
    const r = byClaim.get(i);
    if (!r) return { ...s, verification: "unavailable" };
    if (r.supported === "yes") return { ...s, verification: "yes" };
    const downgraded: SegmentLabel = r.supported === "partial" ? "inferred" : "uncertain";
    return {
      ...s,
      label: downgraded,
      originalLabel: s.originalLabel ?? s.label,
      verification: r.supported,
      note: joinNotes(
        s.note,
        r.supported === "partial"
          ? `Only partly supported by the cited passage${r.reason ? `: ${r.reason}` : "."}`
          : `Not supported by the cited passage${r.reason ? `: ${r.reason}` : "."}`,
      ),
      flags: [...(s.flags ?? []), r.supported === "partial" ? FLAGS.verifierPartial : FLAGS.verifierUnsupported],
    };
  });
}

/** Marks every pending claim as unverified (verifier not configured, over budget or failed). */
export function markUnverified(segments: Segment[]): Segment[] {
  return segments.map((s) => (s.verification === "pending" ? { ...s, verification: "unavailable" } : s));
}

/**
 * The reply as it stood when the learner pressed Stop (FR-CHAT-12). Citations still resolve
 * to the turn's passages (unknown ids are dropped), but nothing was checked or verified, so
 * grounded claims are marked unverified and a segment cut before its label reads as uncertain.
 */
export function stoppedSegments(
  partials: PartialSegment[],
  passages: Array<{ ref: string; chunkId: string; sourceId: string }>,
): Segment[] {
  const byRef = new Map(passages.map((p) => [p.ref, p]));
  const numbers = new Map<string, number>();
  return partials
    .filter((p) => p.text.trim())
    .map((p): Segment => {
      const citations: ResolvedCitation[] = [];
      for (const ref of new Set(p.citations)) {
        const passage = byRef.get(ref);
        if (!passage) continue;
        if (!numbers.has(passage.chunkId)) numbers.set(passage.chunkId, numbers.size + 1);
        citations.push({ ref, n: numbers.get(passage.chunkId)!, chunkId: passage.chunkId, sourceId: passage.sourceId });
      }
      let label: SegmentLabel = p.label ?? "uncertain";
      let note = p.note ?? null;
      if (!p.label) note = "Stopped before this part was finished.";
      if (GROUNDED.includes(label) && citations.length === 0) {
        label = "uncertain";
        note = "No passage from your sources was cited for this.";
      }
      return {
        text: p.text,
        label,
        citations,
        note,
        verification: GROUNDED.includes(label) ? "unavailable" : null,
        flags: ["stopped"],
      };
    });
}
