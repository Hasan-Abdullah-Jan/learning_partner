import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { normalizeSpace, type Block, type ParsedDocument } from "./blocks";

interface Line {
  text: string;
  size: number;
  y: number;
  page: number;
}

export interface ParsedPdf extends ParsedDocument {
  pageCount: number;
  /** Pages with (almost) no text layer: candidates for OCR (ADR-004, FR-SRC-05). */
  lowTextPages: number[];
}

/**
 * Text-layer PDF parsing with pdf.js (ADR-004). Keeps page numbers, infers headings from
 * font size, joins wrapped lines into paragraphs, removes running headers, footers and
 * page numbers. Tables in PDFs come through as text; the ingestion eval decides whether
 * a layout parser is needed.
 */
export async function parsePdf(data: Uint8Array): Promise<ParsedPdf> {
  const task = getDocument({ data: new Uint8Array(data), useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;

  try {
    const pages: Line[][] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      pages.push(toLines(content.items as PdfTextItem[], p));
      page.cleanup();
    }

    const lowTextPages = pages
      .map((lines, i) => ({ page: i + 1, chars: lines.reduce((n, l) => n + l.text.length, 0) }))
      .filter((p) => p.chars < 40)
      .map((p) => p.page);

    const cleaned = removeRunningLines(pages);
    const blocks = toBlocks(cleaned.flat());

    let title: string | undefined;
    try {
      const meta = await doc.getMetadata();
      const info = meta.info as { Title?: unknown } | undefined;
      if (typeof info?.Title === "string" && info.Title.trim()) title = info.Title.trim();
    } catch {
      // Metadata is optional.
    }
    title ??= blocks.find((b) => b.kind === "heading")?.text;

    return { blocks, pageCount: doc.numPages, lowTextPages, title };
  } finally {
    await task.destroy();
  }
}

interface PdfTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
}

function toLines(items: PdfTextItem[], page: number): Line[] {
  const lines: Line[] = [];
  let current: { parts: string[]; size: number; y: number; lastX: number } | null = null;

  const flush = () => {
    if (!current) return;
    const text = normalizeSpace(current.parts.join(""));
    if (text) lines.push({ text, size: current.size, y: current.y, page });
    current = null;
  };

  for (const item of items) {
    if (typeof item.str !== "string") continue;
    const t = item.transform;
    const x = t[4] ?? 0;
    const y = t[5] ?? 0;
    const size = Math.abs(item.height) || Math.hypot(t[2] ?? 0, t[3] ?? 0) || 10;

    if (current && Math.abs(current.y - y) > Math.max(2, current.size * 0.5)) flush();
    if (!current) current = { parts: [], size, y, lastX: x };
    else if (x - current.lastX > size * 0.15 && !current.parts.at(-1)?.endsWith(" ") && !item.str.startsWith(" ")) {
      current.parts.push(" ");
    }
    current.parts.push(item.str);
    current.size = Math.max(current.size, size);
    current.lastX = x + item.width;
    if (item.hasEOL) flush();
  }
  flush();
  return lines;
}

const PAGE_NUMBER = /^(page\s+)?\d{1,4}(\s*(of|\/)\s*\d{1,4})?$/i;

/** Drops page numbers and lines repeated at the top or bottom of most pages. */
function removeRunningLines(pages: Line[][]): Line[][] {
  const edgeCounts = new Map<string, number>();
  // Size is part of the key: a title repeated in a small running header is not itself running.
  const key = (l: Line) => `${Math.round(l.size)}|${l.text.toLowerCase().replace(/\d+/g, "#")}`;
  for (const lines of pages) {
    const edges = new Set([lines[0], lines[1], lines.at(-1), lines.at(-2)].filter(Boolean).map((l) => key(l!)));
    for (const k of edges) edgeCounts.set(k, (edgeCounts.get(k) ?? 0) + 1);
  }
  const threshold = Math.max(3, Math.ceil(pages.length * 0.5));
  return pages.map((lines) =>
    lines.filter((l, i) => {
      if (PAGE_NUMBER.test(l.text)) return false;
      const atEdge = i < 2 || i >= lines.length - 2;
      return !(atEdge && pages.length >= 3 && (edgeCounts.get(key(l)) ?? 0) >= threshold);
    }),
  );
}

function toBlocks(lines: Line[]): Block[] {
  if (!lines.length) return [];

  // Body size: the font size carrying the most text.
  const weight = new Map<number, number>();
  for (const l of lines) {
    const s = Math.round(l.size * 2) / 2;
    weight.set(s, (weight.get(s) ?? 0) + l.text.length);
  }
  const body = [...weight.entries()].sort((a, b) => b[1] - a[1])[0]![0];

  const isHeading = (l: Line) =>
    l.size >= body * 1.15 && l.text.length <= 120 && /[A-Za-z]/.test(l.text) && !/[.,;:]$/.test(l.text);
  const headingSizes = [...new Set(lines.filter(isHeading).map((l) => Math.round(l.size * 2) / 2))].sort(
    (a, b) => b - a,
  );
  const levelOf = (l: Line) => Math.min(3, headingSizes.indexOf(Math.round(l.size * 2) / 2) + 1);

  // A line-end hyphen is usually a soft break ("estima-" + "tor"), but some are real ("F-" +
  // "statistic"). Keep it when the hyphenated word appears unbroken elsewhere in the document, or
  // when the prefix is a single capital letter (F-test, X-ray, T-cell).
  const hyphenatedWords = new Set(lines.flatMap((l) => l.text.toLowerCase().match(/[a-z]+-[a-z]+/g) ?? []));
  const keepsHyphen = (before: string, after: string) => {
    const prefix = before.match(/([A-Za-z]+)-$/)?.[1] ?? "";
    const suffix = after.match(/^[a-z]+/)?.[0] ?? "";
    return /^[A-Z]$/.test(prefix) || hyphenatedWords.has(`${prefix}-${suffix}`.toLowerCase());
  };

  const blocks: Block[] = [];
  let para: Line[] = [];
  const flush = () => {
    if (!para.length) return;
    let text = "";
    for (const l of para) {
      if (!text) text = l.text;
      else if (/[A-Za-z]-$/.test(text) && /^[a-z]/.test(l.text)) {
        text = keepsHyphen(text, l.text) ? text + l.text : text.slice(0, -1) + l.text;
      }
      else text += " " + l.text;
    }
    blocks.push({ kind: "paragraph", text, page: para[0]!.page, pageEnd: para.at(-1)!.page });
    para = [];
  };

  for (const line of lines) {
    if (isHeading(line)) {
      flush();
      const prev = blocks.at(-1);
      // A heading wrapped over two lines arrives as two heading lines of the same size.
      if (prev?.kind === "heading" && prev.page === line.page && prev.level === levelOf(line)) {
        prev.text += " " + line.text;
      } else {
        blocks.push({ kind: "heading", level: levelOf(line), text: line.text, page: line.page });
      }
      continue;
    }
    const last = para.at(-1);
    const newPage = last && last.page !== line.page;
    const gap = last && !newPage ? last.y - line.y : 0;
    // A paragraph break is a larger vertical gap than normal line spacing.
    if (last && !newPage && (gap > line.size * 1.9 || gap < 0)) flush();
    // Across a page break, continue the paragraph only if the last one did not end a sentence.
    if (last && newPage && /[.!?:"”)]$/.test(last.text)) flush();
    para.push(line);
  }
  flush();
  return blocks;
}
