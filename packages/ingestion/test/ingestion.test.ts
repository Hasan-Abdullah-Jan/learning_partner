import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  chunkBlocks,
  contentMatchesKind,
  contextHeader,
  estimateTokens,
  kindFromFileName,
  parseDocx,
  parseMarkdown,
  parsePdf,
  parsePlainText,
  type Block,
} from "../src/index";

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const words = (n: number, word = "cell") => Array.from({ length: n }, () => word).join(" ") + ".";

describe("parsePdf", () => {
  it("keeps headings, levels and page numbers and drops running footers", async () => {
    const doc = await parsePdf(fixture("sample.pdf"));
    expect(doc.pageCount).toBe(5);
    expect(doc.title).toBe("Plant Energy");
    const headings = doc.blocks.filter((b) => b.kind === "heading").map((b) => [b.level, b.text, b.page]);
    expect(headings).toEqual([
      [1, "Plant Energy", 1],
      [2, "Light reactions", 1],
      [2, "The Calvin cycle", 4],
      [2, "Summary", 5],
    ]);
    const text = doc.blocks.map((b) => b.text).join("\n");
    expect(text).not.toMatch(/Biology notes/);
    expect(text).toContain("The light-dependent reactions take place in the thylakoid membranes.");
    expect(doc.lowTextPages).toEqual([]);
  });

  it("joins a paragraph that crosses page breaks and records its page range", async () => {
    const doc = await parsePdf(fixture("sample.pdf"));
    const long = doc.blocks.find((b) => b.text.startsWith("Sentence 1 about photosynthesis"));
    expect(long?.page).toBe(1);
    expect(long?.pageEnd).toBeGreaterThan(1);
    expect(long?.text).toContain("Sentence 30 about photosynthesis");
  });
});

describe("parseDocx", () => {
  it("keeps headings, tables as Markdown and lists", async () => {
    const doc = await parseDocx(fixture("sample.docx"));
    expect(doc.title).toBe("Market Structures");
    expect(doc.blocks.map((b) => b.kind)).toEqual(["heading", "heading", "paragraph", "table", "heading", "list"]);
    expect(doc.blocks[3]!.text).toBe("| Structure | Firms | Pricing power |\n| --- | --- | --- |\n| Monopoly | One | High |");
    expect(doc.blocks[5]!.text).toContain("- Barriers to entry keep rivals out.");
  });
});

describe("parseMarkdown", () => {
  const md = [
    "# Statistics",
    "Intro paragraph",
    "continues here.",
    "",
    "## Variance",
    "$$",
    "\\sigma^2 = E[(X-\\mu)^2]",
    "$$",
    "| a | b |",
    "|---|---|",
    "| 1 | 2 |",
    "```python",
    "# not a heading",
    "x = 1",
    "```",
    "- one",
    "- two",
  ].join("\n");

  it("recognises headings, equations, tables, code and lists", () => {
    const doc = parseMarkdown(md);
    expect(doc.title).toBe("Statistics");
    expect(doc.blocks.map((b) => b.kind)).toEqual([
      "heading",
      "paragraph",
      "heading",
      "equation",
      "table",
      "code",
      "list",
    ]);
    expect(doc.blocks[1]!.text).toBe("Intro paragraph continues here.");
    expect(doc.blocks[5]!.text).toContain("# not a heading");
  });

  it("splits plain text into paragraphs", () => {
    expect(parsePlainText("a\nb\n\n\nc").blocks.map((b) => b.text)).toEqual(["a b", "c"]);
  });
});

describe("chunkBlocks", () => {
  it("records heading paths and page ranges on every chunk", async () => {
    const doc = await parsePdf(fixture("sample.pdf"));
    const chunks = chunkBlocks(doc.blocks);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.headingPath[0]).toBe("Plant Energy");
      expect(c.pageStart).not.toBeNull();
      expect(c.pageEnd).toBeGreaterThanOrEqual(c.pageStart!);
      expect(c.tokenCount).toBeLessThanOrEqual(800);
    }
    expect(chunks.map((c) => c.ordinal)).toEqual(chunks.map((_, i) => i));
  });

  it("starts a new chunk at a section boundary once the chunk has substance", () => {
    const blocks: Block[] = [
      { kind: "heading", level: 1, text: "A" },
      { kind: "paragraph", text: words(250) }, // ~310 tokens
      { kind: "heading", level: 1, text: "B" },
      { kind: "paragraph", text: words(250) },
    ];
    const chunks = chunkBlocks(blocks);
    expect(chunks.map((c) => c.headingPath)).toEqual([["A"], ["B"]]);
  });

  it("merges tiny sections and keeps their headings in the text", () => {
    const blocks: Block[] = [
      { kind: "heading", level: 1, text: "Doc" },
      { kind: "heading", level: 2, text: "Small one" },
      { kind: "paragraph", text: "Alpha." },
      { kind: "heading", level: 2, text: "Small two" },
      { kind: "paragraph", text: "Beta." },
    ];
    const [chunk, ...rest] = chunkBlocks(blocks);
    expect(rest).toHaveLength(0);
    expect(chunk!.headingPath).toEqual(["Doc"]);
    expect(chunk!.content).toBe("Small one\n\nAlpha.\n\nSmall two\n\nBeta.");
  });

  it("splits long sections with overlap and never splits a table", () => {
    const table = "| x | y |\n|---|---|\n" + Array.from({ length: 40 }, (_, i) => `| row ${i} | value ${i} |`).join("\n");
    const paragraph = (i: number) =>
      Array.from({ length: 14 }, (_, j) => `Fact ${i}.${j} says mitochondria make ATP for the cell.`).join(" ");
    const blocks: Block[] = [
      { kind: "heading", level: 1, text: "Long" },
      ...Array.from({ length: 12 }, (_, i) => ({ kind: "paragraph" as const, text: paragraph(i) })),
      { kind: "table", text: table },
    ];
    const chunks = chunkBlocks(blocks);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.filter((c) => c.content.includes(table))).toHaveLength(1);
    expect(chunks.some((c) => c.content.includes("| row 20 |") && !c.content.includes(table))).toBe(false);
    // Overlap: each chunk after a size split opens with sentences that closed the previous one.
    for (let i = 1; i < chunks.length - 1; i++) {
      const opening = chunks[i]!.content.slice(0, 60);
      expect(chunks[i - 1]!.content).toContain(opening);
    }
  });

  it("breaks a paragraph longer than the limit at sentence boundaries", () => {
    const sentences = Array.from({ length: 200 }, (_, i) => `This is sentence number ${i}.`).join(" ");
    const chunks = chunkBlocks([{ kind: "paragraph", text: sentences }]);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(estimateTokens(c.content)).toBeLessThanOrEqual(800);
    expect(chunks[0]!.content.endsWith(".")).toBe(true);
  });
});

describe("contextHeader", () => {
  it("joins the title and section path without repeating the title", () => {
    expect(contextHeader("Plant Energy", ["Plant Energy", "Light reactions"])).toBe("Plant Energy › Light reactions");
    expect(contextHeader("notes.pdf", [])).toBe("notes.pdf");
  });
});

describe("file type checks", () => {
  it("maps extensions to kinds", () => {
    expect(kindFromFileName("Lecture 3.PDF")).toBe("pdf");
    expect(kindFromFileName("essay.docx")).toBe("docx");
    expect(kindFromFileName("notes.md")).toBe("markdown");
    expect(kindFromFileName("a.txt")).toBe("text");
    expect(kindFromFileName("virus.exe")).toBeNull();
  });

  it("checks the bytes match the claimed kind", () => {
    expect(contentMatchesKind(fixture("sample.pdf"), "pdf")).toBe(true);
    expect(contentMatchesKind(fixture("sample.docx"), "docx")).toBe(true);
    expect(contentMatchesKind(fixture("sample.docx"), "pdf")).toBe(false);
    expect(contentMatchesKind(fixture("sample.pdf"), "text")).toBe(false);
    expect(contentMatchesKind(new TextEncoder().encode("# Héllo wörld"), "markdown")).toBe(true);
  });
});
