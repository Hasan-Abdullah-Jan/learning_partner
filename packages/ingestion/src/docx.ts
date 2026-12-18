import mammoth from "mammoth";
import { parse, type HTMLElement } from "node-html-parser";
import { normalizeSpace, type Block, type ParsedDocument } from "./blocks";

/** DOCX → HTML (mammoth keeps headings, lists and tables) → blocks. DOCX has no fixed pages. */
export async function parseDocx(data: Uint8Array): Promise<ParsedDocument> {
  const { value: html } = await mammoth.convertToHtml({ buffer: Buffer.from(data) });
  return htmlToDocument(html);
}

export function htmlToDocument(html: string): ParsedDocument {
  const root = parse(html);
  const blocks: Block[] = [];
  for (const node of root.childNodes) {
    if (node.nodeType === 1) visit(node as HTMLElement, blocks);
    else {
      const text = normalizeSpace(node.text);
      if (text) blocks.push({ kind: "paragraph", text });
    }
  }
  const firstHeading = blocks.find((b) => b.kind === "heading");
  return { blocks, title: firstHeading?.text };
}

function visit(el: HTMLElement, blocks: Block[]) {
  const tag = el.tagName?.toLowerCase() ?? "";
  const heading = /^h([1-6])$/.exec(tag);
  if (heading) {
    const text = normalizeSpace(el.text);
    if (text) blocks.push({ kind: "heading", level: Number(heading[1]), text });
    return;
  }
  switch (tag) {
    case "p": {
      const text = normalizeSpace(el.text);
      if (text) blocks.push({ kind: "paragraph", text });
      return;
    }
    case "ul":
    case "ol": {
      const items = el.querySelectorAll(":scope > li").map((li, i) => {
        const marker = tag === "ol" ? `${i + 1}.` : "-";
        return `${marker} ${normalizeSpace(li.text)}`;
      });
      if (items.length) blocks.push({ kind: "list", text: items.join("\n") });
      return;
    }
    case "table":
      blocks.push({ kind: "table", text: tableToMarkdown(el) });
      return;
    case "pre":
      blocks.push({ kind: "code", text: "```\n" + el.text.trimEnd() + "\n```" });
      return;
    default:
      for (const child of el.childNodes) {
        if (child.nodeType === 1) visit(child as HTMLElement, blocks);
      }
  }
}

/** Tables become Markdown pipe tables so the model and the reader see rows and columns. */
function tableToMarkdown(table: HTMLElement): string {
  const rows = table
    .querySelectorAll("tr")
    .map((tr) => tr.querySelectorAll("th, td").map((cell) => normalizeSpace(cell.text).replace(/\|/g, "\\|")));
  if (!rows.length) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const line = (cells: string[]) => "| " + Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ") + " |";
  const [header, ...body] = rows;
  return [line(header ?? []), line(Array.from({ length: width }, () => "---")), ...body.map(line)].join("\n");
}
