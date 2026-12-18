// Golden document set (PRD §22.1, §25.2): five original documents across three domains, parsed and
// chunked exactly as the ingestion worker does, plus 60 questions with verbatim evidence quotes.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { chunkBlocks, contextHeader, embeddingInput, parseFile, type Chunk, type FileKind } from "@lp/ingestion";

const GOLDEN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "golden");

const manifestSchema = z.object({
  version: z.number(),
  documents: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      domain: z.string(),
      format: z.enum(["markdown", "docx", "pdf"]),
      file: z.string(),
    }),
  ),
});

export const QUESTION_TYPES = ["fact", "concept", "paraphrase", "multi", "unanswerable"] as const;

const questionsSchema = z.object({
  version: z.number(),
  questions: z.array(
    z.object({
      id: z.string(),
      doc: z.string(),
      type: z.enum(QUESTION_TYPES),
      question: z.string().min(5),
      evidence: z.array(z.string().min(10)),
      answer: z.string(),
    }),
  ),
});

export type GoldenDocumentMeta = z.infer<typeof manifestSchema>["documents"][number];
export type GoldenQuestion = z.infer<typeof questionsSchema>["questions"][number];

export interface GoldenChunk extends Chunk {
  docId: string;
  header: string;
  embedText: string;
}

export interface GoldenSet {
  documents: GoldenDocumentMeta[];
  questions: GoldenQuestion[];
  chunks: GoldenChunk[];
}

/** Whitespace, quotes and dashes vary between formats (PDF line breaks, DOCX smart quotes). */
export function normalizeText(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐‑–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** A chunk is relevant to a question when it contains one of the evidence quotes. */
export function matchesEvidence(chunkContent: string, evidence: string): boolean {
  return normalizeText(chunkContent).includes(normalizeText(evidence));
}

export function loadGoldenMeta(): Pick<GoldenSet, "documents" | "questions"> {
  const manifest = manifestSchema.parse(JSON.parse(fs.readFileSync(path.join(GOLDEN_DIR, "manifest.json"), "utf8")));
  const questions = questionsSchema.parse(JSON.parse(fs.readFileSync(path.join(GOLDEN_DIR, "questions.json"), "utf8")));
  return { documents: manifest.documents, questions: questions.questions };
}

/** Parses and chunks every golden document with the production pipeline. */
export async function loadGoldenSet(): Promise<GoldenSet> {
  const { documents, questions } = loadGoldenMeta();
  const chunks: GoldenChunk[] = [];
  for (const doc of documents) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(GOLDEN_DIR, "documents", doc.file)));
    const parsed = await parseFile(doc.format as FileKind, bytes);
    for (const chunk of chunkBlocks(parsed.blocks)) {
      const header = contextHeader(doc.title, chunk.headingPath);
      chunks.push({ ...chunk, docId: doc.id, header, embedText: embeddingInput(header, chunk.content) });
    }
  }
  return { documents, questions, chunks };
}
