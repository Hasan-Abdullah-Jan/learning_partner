import type { Block, ParsedDocument } from "./blocks";

const FENCE = /^(```|~~~)/;
const ATX_HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s+/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;

/**
 * Parses Markdown into blocks. Handles ATX headings, fenced code, $$ display equations,
 * pipe tables, lists and paragraphs: the structure that chunking needs, not full CommonMark.
 */
export function parseMarkdown(source: string): ParsedDocument {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    const text = paragraph.join(" ").trim();
    if (text) blocks.push({ kind: "paragraph", text });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";

    if (FENCE.test(line.trim())) {
      flushParagraph();
      const fence = line.trim().slice(0, 3);
      const body: string[] = [line];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith(fence)) body.push(lines[i++] ?? "");
      if (i < lines.length) body.push(lines[i] ?? "");
      blocks.push({ kind: "code", text: body.join("\n") });
      continue;
    }

    if (line.trim().startsWith("$$")) {
      flushParagraph();
      const body: string[] = [line];
      const closedOnSameLine = line.trim().length > 2 && line.trim().endsWith("$$");
      if (!closedOnSameLine) {
        i++;
        while (i < lines.length && !(lines[i] ?? "").trim().endsWith("$$")) body.push(lines[i++] ?? "");
        if (i < lines.length) body.push(lines[i] ?? "");
      }
      blocks.push({ kind: "equation", text: body.join("\n") });
      continue;
    }

    const heading = ATX_HEADING.exec(line);
    if (heading) {
      flushParagraph();
      blocks.push({ kind: "heading", level: heading[1]!.length, text: heading[2]!.trim() });
      continue;
    }

    if (TABLE_ROW.test(line)) {
      flushParagraph();
      const rows: string[] = [];
      while (i < lines.length && TABLE_ROW.test(lines[i] ?? "")) rows.push((lines[i++] ?? "").trim());
      i--;
      blocks.push({ kind: "table", text: rows.join("\n") });
      continue;
    }

    if (LIST_ITEM.test(line)) {
      flushParagraph();
      const items: string[] = [];
      while (i < lines.length) {
        const current = lines[i] ?? "";
        if (LIST_ITEM.test(current)) items.push(current.trim());
        else if (current.trim() && /^\s{2,}/.test(current) && items.length) {
          items[items.length - 1] += " " + current.trim();
        } else break;
        i++;
      }
      i--;
      blocks.push({ kind: "list", text: items.join("\n") });
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      continue;
    }
    paragraph.push(line.trim());
  }
  flushParagraph();

  const firstHeading = blocks.find((b) => b.kind === "heading" && b.level === 1);
  return { blocks, title: firstHeading?.text };
}

/** Plain text: paragraphs separated by blank lines, no structure. */
export function parsePlainText(source: string): ParsedDocument {
  const blocks: Block[] = source
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean)
    .map((text) => ({ kind: "paragraph", text }));
  return { blocks };
}
