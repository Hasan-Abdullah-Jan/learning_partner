import { z } from "zod";
import type { CallContext, Gateway } from "./gateway";
import { EXTRACT_CONCEPTS_PROMPT } from "./prompts/extract-concepts";

export const conceptListSchema = z.object({
  concepts: z.array(
    z.object({
      name: z.string(),
      definition: z.string(),
      passage: z.number().int(),
      quote: z.string(),
      importance: z.number(),
      prerequisites: z.array(z.string()),
    }),
  ),
});

export interface PassageInput {
  /** Database id of the chunk the passage comes from. */
  chunkId: string;
  headingPath: string[];
  content: string;
}

export interface ExtractedConcept {
  name: string;
  definition: string;
  chunkId: string;
  quote: string;
  importance: number;
  prerequisites: string[];
}

export interface ExtractionResult {
  concepts: ExtractedConcept[];
  /** Concepts dropped because their quote was not found verbatim in the cited passage. */
  rejected: number;
  promptVersion: string;
}

const TASK = "ingest.extractConcepts";
/** Passages per model call: keeps requests well inside the context budget. */
const BATCH_TOKENS = 30_000;
const MAX_CONCEPTS = 40;

/**
 * FR-SRC-10: proposes concepts with cited definitions. Grounding is enforced here, not
 * trusted: a concept survives only if its quote appears verbatim in the passage it cites.
 */
export async function extractConcepts(
  gateway: Gateway,
  input: { title: string; passages: PassageInput[] },
  ctx: CallContext,
): Promise<ExtractionResult> {
  const byName = new Map<string, ExtractedConcept>();
  let rejected = 0;

  for (const batch of batches(input.passages, BATCH_TOKENS)) {
    const numbered = batch.map((p, i) => ({ number: i + 1, passage: p }));
    const result = await gateway.generateObject(
      TASK,
      {
        system: EXTRACT_CONCEPTS_PROMPT.system,
        user: EXTRACT_CONCEPTS_PROMPT.render({
          title: input.title,
          passages: numbered.map(({ number, passage }) => ({
            number,
            heading: passage.headingPath.join(" › "),
            text: passage.content,
          })),
        }),
        schema: conceptListSchema,
        promptVersion: EXTRACT_CONCEPTS_PROMPT.version,
        maxTokens: 16000,
      },
      ctx,
    );

    for (const c of result.concepts) {
      const passage = numbered.find((n) => n.number === c.passage)?.passage;
      const name = c.name.trim().slice(0, 200);
      const quote = passage ? findVerbatim(passage.content, c.quote) : null;
      if (!passage || !name || !quote || !c.definition.trim()) {
        rejected++;
        continue;
      }
      const key = name.toLowerCase();
      const candidate: ExtractedConcept = {
        name,
        definition: c.definition.trim().slice(0, 2000),
        chunkId: passage.chunkId,
        quote,
        importance: clamp01(c.importance),
        prerequisites: c.prerequisites.map((p) => p.trim()).filter(Boolean),
      };
      const existing = byName.get(key);
      if (!existing || candidate.importance > existing.importance) byName.set(key, candidate);
    }
  }

  const concepts = [...byName.values()].sort((a, b) => b.importance - a.importance).slice(0, MAX_CONCEPTS);
  const names = new Map(concepts.map((c) => [c.name.toLowerCase(), c.name]));
  for (const c of concepts) {
    c.prerequisites = [
      ...new Set(
        c.prerequisites
          .map((p) => names.get(p.toLowerCase()))
          .filter((p): p is string => p !== undefined && p !== c.name),
      ),
    ];
  }
  return { concepts, rejected, promptVersion: EXTRACT_CONCEPTS_PROMPT.version };
}

function batches(passages: PassageInput[], maxTokens: number): PassageInput[][] {
  const out: PassageInput[][] = [];
  let current: PassageInput[] = [];
  let tokens = 0;
  for (const p of passages) {
    const t = Math.ceil(p.content.length / 4);
    if (current.length && tokens + t > maxTokens) {
      out.push(current);
      current = [];
      tokens = 0;
    }
    current.push(p);
    tokens += t;
  }
  if (current.length) out.push(current);
  return out;
}

/**
 * Returns the passage's own text for `quote` when the quote occurs in it, ignoring only
 * differences in whitespace, quote marks and dashes; otherwise null. The stored quote is
 * always the passage's exact wording.
 */
export function findVerbatim(passage: string, quote: string): string | null {
  const q = canonical(quote.trim());
  if (q.text.length < 12) return null;
  const p = canonical(passage);
  const at = p.text.indexOf(q.text);
  if (at < 0) return null;
  const start = p.map[at]!;
  const end = p.map[at + q.text.length - 1]! + 1;
  return passage.slice(start, end);
}

function canonical(s: string): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  let lastSpace = true;
  for (let i = 0; i < s.length; i++) {
    let ch = s[i]!;
    if (/\s/.test(ch)) {
      if (lastSpace) continue;
      ch = " ";
      lastSpace = true;
    } else {
      lastSpace = false;
      ch = ch
        .replace(/[‘’ʼ]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/[–—]/g, "-")
        .toLowerCase();
    }
    text += ch;
    map.push(i);
  }
  if (text.endsWith(" ")) {
    text = text.slice(0, -1);
    map.pop();
  }
  return { text, map };
}

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5;
}
