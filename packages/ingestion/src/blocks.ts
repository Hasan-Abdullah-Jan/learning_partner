/**
 * The document model every parser produces (PRD §18.5 step 1): an ordered list of
 * blocks with structure (headings) and, where the format has pages, page numbers.
 */
export type BlockKind = "heading" | "paragraph" | "list" | "table" | "equation" | "code";

export interface Block {
  kind: BlockKind;
  text: string;
  /** Heading level, 1 = top. Only for headings. */
  level?: number;
  /** 1-based page number. Absent for formats without pages (Markdown, text, DOCX). */
  page?: number;
  /** Last page, when a block (a paragraph) runs across a page break. */
  pageEnd?: number;
}

export interface ParsedDocument {
  blocks: Block[];
  /** Number of pages, for paged formats. */
  pageCount?: number;
  /** Title found in the document itself (first top-level heading or PDF metadata). */
  title?: string;
}

/** Tables, equations and code must never be split across chunks (PRD §18.5 step 2). */
export function isAtomic(kind: BlockKind): boolean {
  return kind === "table" || kind === "equation" || kind === "code";
}

/** Collapses runs of whitespace; keeps text comparable across parsers. */
export function normalizeSpace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
