# ADR-004: Document parsing and OCR

- **Status:** Accepted
- **Date:** 2026-12-18
- **PRD references:** §18.5, FR-SRC-01..07

## Context
Grounded answers need text with page numbers, headings and structure. Inputs in the MVP: text-based PDF, DOCX, TXT/MD, pasted text, URLs, images, and (P1) scanned PDFs.

## Options considered
1. **Node libraries only** (pdf.js text extraction, a DOCX-to-HTML converter, an article extractor for URLs). TypeScript stack, free; weak on tables, multi-column layout and scans.
2. **Python worker with layout-aware parsers.** Better tables and layout; adds a second language and runtime.
3. **Managed document-AI / vision model via the Gateway.** Best on scans, images, handwriting and equations; per-page cost.

## Decision
A layered approach:
1. **Default:** Node extraction (pdf.js for PDFs, keeping page numbers; DOCX converter; Markdown/TXT directly; Readability-style extraction for URLs).
2. **Fallback per page:** pages with no or very little text layer, and all images, go to a **vision-capable model through the AI Gateway** for OCR and description (task `ingest.ocr`, metered).
3. **Later:** add a Python layout-parsing worker only if the ingestion eval shows table/equation extraction failing our grounding targets.

## Consequences
- Fast start with no new runtime.
- OCR cost scales with scanned pages only; tracked in `ai_usage`.
- Tables in text PDFs may be imperfect at first; the ingestion eval on the golden set will tell us.

## Revisit when
Grounding eval failures are traced to parsing quality, or OCR costs exceed 15% of AI spend.
