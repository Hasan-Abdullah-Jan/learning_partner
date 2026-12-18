import { beforeAll, describe, expect, it } from "vitest";
import { loadGoldenSet, matchesEvidence, normalizeText, type GoldenSet } from "../evals/golden";

let golden: GoldenSet;
beforeAll(async () => {
  golden = await loadGoldenSet();
});

describe("golden set shape (PRD §25.2)", () => {
  it("has 5 documents across 3 domains in every upload format", () => {
    expect(golden.documents).toHaveLength(5);
    expect(new Set(golden.documents.map((d) => d.domain)).size).toBe(3);
    expect(new Set(golden.documents.map((d) => d.format))).toEqual(new Set(["markdown", "docx", "pdf"]));
  });

  it("has 60 questions with unique ids: 10 answerable and 2 unanswerable per document", () => {
    expect(golden.questions).toHaveLength(60);
    expect(new Set(golden.questions.map((q) => q.id)).size).toBe(60);
    for (const doc of golden.documents) {
      const mine = golden.questions.filter((q) => q.doc === doc.id);
      expect(mine.filter((q) => q.type !== "unanswerable"), doc.id).toHaveLength(10);
      expect(mine.filter((q) => q.type === "unanswerable"), doc.id).toHaveLength(2);
    }
  });

  it("gives evidence for every answerable question and none for unanswerable ones", () => {
    for (const q of golden.questions) {
      if (q.type === "unanswerable") expect(q.evidence, q.id).toEqual([]);
      else expect(q.evidence.length, q.id).toBeGreaterThan(0);
    }
  });
});

describe("golden documents survive parsing and chunking", () => {
  it("splits each document into several passages", () => {
    for (const doc of golden.documents) {
      expect(golden.chunks.filter((c) => c.docId === doc.id).length, doc.id).toBeGreaterThanOrEqual(3);
    }
  });

  it("keeps the document title in every passage's context header (including PDFs with running headers)", () => {
    for (const chunk of golden.chunks) {
      const title = golden.documents.find((d) => d.id === chunk.docId)!.title;
      expect(chunk.header.startsWith(title), `${chunk.docId} #${chunk.ordinal}`).toBe(true);
      expect(chunk.headingPath.length, `${chunk.docId} #${chunk.ordinal}`).toBeGreaterThan(0);
    }
  });

  it("drops running headers and page numbers from PDF passages", () => {
    for (const chunk of golden.chunks.filter((c) => c.docId === "instrumental-variables")) {
      expect(chunk.content).not.toMatch(/Page \d/);
    }
  });

  it("finds every evidence quote verbatim inside a single passage", () => {
    const missing: string[] = [];
    for (const q of golden.questions) {
      for (const quote of q.evidence) {
        const hit = golden.chunks.some((c) => matchesEvidence(c.content, quote));
        if (!hit) missing.push(`${q.id}: ${quote}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("does not leak answers to unanswerable questions (spot check on key terms)", () => {
    const all = normalizeText(golden.chunks.map((c) => c.content).join(" "));
    for (const term of ["cori cycle", "molecular weight", "clustered standard errors", "elasticity of supply"]) {
      expect(all.includes(term), term).toBe(false);
    }
  });
});
