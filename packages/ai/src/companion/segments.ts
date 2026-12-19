import { z } from "zod";
import { parsePartialJson } from "./partial-json";

/** PRD §11.2 claim provenance labels. */
export const SEGMENT_LABELS = ["sourced", "corroborated", "inferred", "background", "uncertain"] as const;
export type SegmentLabel = (typeof SEGMENT_LABELS)[number];

/** What the model returns for a turn (structured output). Citations are passage ids such as "S1:c3". */
export const turnOutputSchema = z.object({
  segments: z
    .array(
      z.object({
        text: z.string().describe("Markdown. One claim or a short run of claims that share a label."),
        label: z.enum(SEGMENT_LABELS),
        citations: z.array(z.string()).describe('Passage ids exactly as given, e.g. "S1:c3". Empty when none apply.'),
        note: z
          .string()
          .nullable()
          .describe("Short reason for an uncertain label, or the caveat for background claims. Null otherwise."),
      }),
    )
    .min(1),
});
export type TurnOutput = z.infer<typeof turnOutputSchema>;
export type RawSegment = TurnOutput["segments"][number];

/** A segment while it is still streaming: any field may be missing or cut short. */
export interface PartialSegment {
  text: string;
  label?: SegmentLabel;
  citations: string[];
  note?: string | null;
}

/**
 * Reads the segments out of an incomplete JSON document. Safe to call on every delta:
 * strings cut mid-way come back as their prefix; a label is reported only once complete.
 */
export function readPartialSegments(json: string): PartialSegment[] {
  if (!json.trim()) return [];
  const parsed = parsePartialJson(json);
  const segments = (parsed as { segments?: unknown })?.segments;
  if (!Array.isArray(segments)) return [];
  return segments.flatMap((s): PartialSegment[] => {
    if (!s || typeof s !== "object") return [];
    const seg = s as Record<string, unknown>;
    const label = SEGMENT_LABELS.find((l) => l === seg.label);
    return [
      {
        text: typeof seg.text === "string" ? seg.text : "",
        label,
        citations: Array.isArray(seg.citations) ? seg.citations.filter((c): c is string => typeof c === "string") : [],
        note: typeof seg.note === "string" ? seg.note : null,
      },
    ];
  });
}

export type Verification = "yes" | "partial" | "no" | "pending" | "unavailable";

/** A citation resolved to a real passage of the learner's sources. */
export interface ResolvedCitation {
  ref: string;
  /** Display number within the message: [1], [2] … in order of first use. */
  n: number;
  chunkId: string;
  sourceId: string;
}

/** A segment as stored in messages.segments and rendered by the app. */
export interface Segment {
  text: string;
  label: SegmentLabel;
  citations: ResolvedCitation[];
  note: string | null;
  /** Citation Verifier result for sourced/corroborated segments; null where it does not apply. */
  verification: Verification | null;
  /** The label the model gave, when a check changed it. */
  originalLabel?: SegmentLabel;
  /** Machine-readable reasons for any change: see verify.ts. */
  flags?: string[];
}
