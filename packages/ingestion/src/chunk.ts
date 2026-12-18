import { isAtomic, type Block } from "./blocks";

export interface Chunk {
  ordinal: number;
  content: string;
  headingPath: string[];
  pageStart: number | null;
  pageEnd: number | null;
  tokenCount: number;
}

export interface ChunkOptions {
  /** Chunks grow to at least this size before a section boundary closes them. */
  minTokens: number;
  /** Hard ceiling, except for a single table/equation/code block larger than this. */
  maxTokens: number;
  /** Share of maxTokens repeated at the start of the next chunk within the same section. */
  overlap: number;
}

/** PRD §18.5: ~400–800 tokens with ~15% overlap. */
export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = { minTokens: 400, maxTokens: 800, overlap: 0.15 };

/**
 * Provider-neutral token estimate (~4 characters per token for English prose). Used for
 * chunk sizing only; billing uses the provider's own counts.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

interface Unit {
  text: string;
  tokens: number;
  path: string[];
  pageStart?: number;
  pageEnd?: number;
  atomic: boolean;
}

/**
 * Structure-aware chunking (FR-SRC-07). Chunks follow sections: a heading change closes the
 * current chunk once it has reasonable size; long sections are split between paragraphs
 * (or sentences, for very long paragraphs) with overlap; tables, equations and code blocks
 * are never split. Every chunk records its heading path and page range.
 */
export function chunkBlocks(blocks: Block[], options: Partial<ChunkOptions> = {}): Chunk[] {
  const opts = { ...DEFAULT_CHUNK_OPTIONS, ...options };
  const units = toUnits(blocks, opts.maxTokens);
  const chunks: Chunk[] = [];
  let current: Unit[] = [];
  let tokens = 0;

  const emit = () => {
    if (!current.length) return;
    const pages = current.flatMap((u) => [u.pageStart, u.pageEnd]).filter((p): p is number => p !== undefined);
    const headingPath = commonPrefix(current.map((u) => u.path));
    // When small sections share a chunk, keep their sub-headings in the text.
    const parts: string[] = [];
    let previous = headingPath;
    for (const u of current) {
      if (!samePath(u.path, previous) && u.path.length > headingPath.length) {
        parts.push(u.path.slice(headingPath.length).join(" › "));
      }
      parts.push(u.text);
      previous = u.path;
    }
    const content = parts.join("\n\n");
    chunks.push({
      ordinal: chunks.length,
      content,
      headingPath,
      pageStart: pages.length ? Math.min(...pages) : null,
      pageEnd: pages.length ? Math.max(...pages) : null,
      tokenCount: estimateTokens(content),
    });
  };

  for (const unit of units) {
    const sectionChanged = current.length > 0 && !samePath(current.at(-1)!.path, unit.path);

    if (sectionChanged && tokens >= opts.minTokens / 2) {
      emit();
      current = [];
      tokens = 0;
    } else if (current.length && tokens + unit.tokens > opts.maxTokens) {
      emit();
      // Overlap: repeat trailing non-atomic units of the same section, up to the budget.
      const carry: Unit[] = [];
      let carried = 0;
      const budget = opts.maxTokens * opts.overlap;
      for (let i = current.length - 1; i >= 0; i--) {
        const u = current[i]!;
        if (u.atomic || !samePath(u.path, unit.path)) break;
        if (carried + u.tokens > budget) {
          // Too big to repeat whole: repeat its closing sentences instead.
          const tail = tailSentences(u.text, budget - carried);
          if (tail) carry.unshift({ ...u, text: tail, tokens: estimateTokens(tail), pageStart: u.pageEnd });
          break;
        }
        carry.unshift(u);
        carried += u.tokens;
      }
      carried = carry.reduce((n, u) => n + u.tokens, 0);
      current = carry;
      tokens = carried;
    }
    current.push(unit);
    tokens += unit.tokens;
  }
  emit();
  return chunks;
}

function toUnits(blocks: Block[], maxTokens: number): Unit[] {
  const units: Unit[] = [];
  let path: string[] = [];
  for (const block of blocks) {
    if (block.kind === "heading") {
      const level = Math.max(1, block.level ?? 1);
      path = [...path.slice(0, level - 1), block.text];
      continue;
    }
    const base = { path, pageStart: block.page, pageEnd: block.pageEnd ?? block.page };
    if (isAtomic(block.kind) || estimateTokens(block.text) <= maxTokens * 0.6) {
      units.push({ ...base, text: block.text, tokens: estimateTokens(block.text), atomic: isAtomic(block.kind) });
      continue;
    }
    // Long paragraphs or lists: split at sentence (or line) boundaries into pieces.
    for (const piece of splitLong(block.text, Math.floor(maxTokens * 0.4))) {
      units.push({ ...base, text: piece, tokens: estimateTokens(piece), atomic: false });
    }
  }
  return units;
}

function splitLong(text: string, targetTokens: number): string[] {
  const sentences = text.includes("\n") ? text.split("\n") : (text.match(/[^.!?]+(?:[.!?]+["”’)]?\s*|$)/g) ?? [text]);
  const pieces: string[] = [];
  let buf = "";
  for (const s of sentences) {
    const sep = text.includes("\n") ? "\n" : "";
    if (buf && estimateTokens(buf + s) > targetTokens) {
      pieces.push(buf.trim());
      buf = "";
    }
    buf += (buf && sep) + s;
  }
  if (buf.trim()) pieces.push(buf.trim());
  // A single sentence longer than the target is hard-wrapped at a word boundary.
  return pieces.flatMap((p) => hardWrap(p, targetTokens * 4));
}

/** The longest run of closing sentences of `text` that fits in `maxTokens`, or "". */
function tailSentences(text: string, maxTokens: number): string {
  const sentences = text.match(/[^.!?]+(?:[.!?]+["”’)]?\s*|$)/g) ?? [];
  let tail = "";
  for (let i = sentences.length - 1; i >= 0; i--) {
    const next = sentences[i]! + tail;
    if (estimateTokens(next.trim()) > maxTokens) break;
    tail = next;
  }
  return tail.trim();
}

function hardWrap(text: string, maxChars: number): string[] {
  if (text.length <= maxChars * 1.5) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > maxChars) {
    const cut = rest.lastIndexOf(" ", maxChars);
    const at = cut > maxChars * 0.5 ? cut : maxChars;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

function samePath(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function commonPrefix(paths: string[][]): string[] {
  const [first, ...rest] = paths;
  if (!first) return [];
  let n = first.length;
  for (const p of rest) {
    let i = 0;
    while (i < n && i < p.length && p[i] === first[i]) i++;
    n = i;
  }
  return first.slice(0, n);
}

/**
 * The one-line context header prepended to a chunk before embedding (PRD §18.5 step 3):
 * document title and section path, so retrieval knows where a passage sits.
 */
export function contextHeader(title: string, headingPath: string[]): string {
  const parts = [title.trim(), ...headingPath.map((h) => h.trim())].filter(Boolean);
  // A document's first heading often repeats its title.
  if (parts.length > 1 && parts[0]!.toLowerCase() === parts[1]!.toLowerCase()) parts.splice(1, 1);
  return parts.join(" › ");
}

/** The text that is embedded for a chunk: its context header, then its content (PRD §18.5 step 3). */
export function embeddingInput(header: string, content: string): string {
  return header ? `${header}\n\n${content}` : content;
}
