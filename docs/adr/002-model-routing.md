# ADR-002: Model routing through the AI Gateway

- **Status:** Proposed (pilot eval pending; needs provider API keys)
- **Date:** 2026-12-18
- **PRD references:** §18.3, §22, §23, FR-OPS-01, FR-OPS-02

## Context
The PRD requires provider independence: no feature code calls a vendor SDK directly. Model choice per task must be driven by measured quality per unit cost, and must be changeable by configuration.

## Options considered
1. **Call one provider's SDK directly from features.** Fastest to start; locks us in and makes every model change a code change.
2. **Thin internal Gateway with a routing config (task → tier → primary + fallback model).** Small amount of code; swaps are config + eval.
3. **Third-party LLM proxy/router service.** Another vendor in the data path; adds cost and a privacy review.

## Decision
Option 2. All model calls go through `packages/ai/gateway`. A routing file (`packages/ai/routing.yaml`) maps each named task (e.g. `companion.turn`, `grade.freeText`, `verify.citations`) to a tier (`fast`, `main`, `deep`, `embed`) and each tier to a primary and fallback model. The Gateway may use a provider-agnostic SDK internally, but that SDK is never imported outside the Gateway.

## Pilot eval (to complete before Days 11–17)
Run the same 30 questions over the golden document set against 2–3 candidate models per tier. Record, per candidate:
- grounding faithfulness and citation precision (§22.1),
- grading agreement on 30 human-graded answers,
- p50/p95 first-token latency,
- cost per task, including prompt-cache effects.

Choose the cheapest model per tier that meets the §22.3 gates. Also confirm, for each provider, that API data is not used for training and that retention terms are acceptable (§20.3).

## Consequences
- Every call is metered (tokens, cost, latency, prompt version) in `ai_usage`.
- Per-user daily budgets are enforced in one place.
- Fallback on provider error, timeout or refusal is automatic.

## Revisit when
A tier's quality or cost changes materially, or a provider changes data-use terms.
