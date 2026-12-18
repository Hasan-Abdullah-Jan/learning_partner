# Golden set

A fixed set of documents and questions for the retrieval and grounding evals (PRD §22.1, §25.2).

| Document | Domain | Format |
|---|---|---|
| Cellular Respiration | Biology | Markdown |
| Photosynthesis | Biology | DOCX |
| Instrumental Variables | Economics | PDF (3 pages, running header and page numbers) |
| Price Elasticity of Demand | Economics | Markdown |
| The Hanseatic League | History | PDF |

All text was written for this project and is released under CC0. The two biology documents share vocabulary (ATP synthase, proton gradients) and the two economics documents share terms such as "elasticity" and "demand curve". That gives retrieval hard negatives.

## Files

- `sources/*.md`: the text of each document. Edit these, then run `node evals/golden/build.mjs` from `packages/ai` to regenerate `documents/`. Building the PDFs needs Playwright with Chromium.
- `documents/`: the files the evals parse, in their upload formats. They go through the same parser and chunker as real uploads.
- `manifest.json`: title, domain and format of each document.
- `questions.json`: 60 questions. For each document there are 10 answerable and 2 unanswerable questions. Every answerable question lists verbatim **evidence** quotes. A retrieved passage is relevant when it contains one of them. Types:
  - `fact`: a direct look-up.
  - `concept`: asks for an explanation.
  - `paraphrase`: shares few words with the text, so it tests the semantic side of search.
  - `multi`: needs several passages; one of these spans both biology documents.
  - `unanswerable`: plausible but not covered by any document. These are for the honesty and grounding evals: the companion must say the sources don't cover it.

`test/golden.test.ts` checks the shape of the set. It also checks that every quote is still found in a single parsed passage, so a parser or chunker change that breaks the set fails CI.

## Retrieval eval

```bash
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54322/postgres pnpm --filter @lp/ai eval:retrieval
```

The eval loads the set into a throwaway Space inside a transaction it rolls back. It then runs each answerable question through `public.match_chunks` as the learner, so row-level security applies. It reports recall@8, MRR, hit@1 and hit@3, broken down by question type and by document. Use `--gate` to fail below the PRD targets (recall@8 ≥ 0.85, MRR ≥ 0.6) and `--json <file>` to save the full report.

How to read the numbers:

- With `AI_EMBED_PROVIDER=local`, the deterministic hash embedder only measures the keyword side of hybrid search. Real numbers need `OPENAI_API_KEY`. CI runs the eval as a report, not a gate.
- The set has about 27 passages. That makes recall@8 lenient, so watch hit@1, hit@3 and MRR, and grow the set as real failures arrive. PRD §22: every real failure becomes a permanent test.
