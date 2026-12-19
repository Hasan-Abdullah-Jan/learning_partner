import type { LocalTaskHandler } from "../providers/local-text";
import type { ObjectRequest } from "../providers/types";
import { CRISIS_RESOURCES } from "../prompts/companion";
import type { RouterOutput } from "./orchestrator";
import type { TurnOutput } from "./segments";
import type { VerifierOutput } from "./verify";

/**
 * DEVELOPMENT AND TESTS ONLY. Stand-ins for the companion's model tasks, used when
 * AI_TEXT_PROVIDER=local. They work by word overlap and copy sentences from the passages
 * they are given, so the streaming UI, citations, checks, persistence and evals can run
 * without a key. They show the pipeline works, never that answers are good.
 */
export const DEV_COMPANION_HANDLERS: Record<string, LocalTaskHandler> = {
  "companion.route": devRoute,
  "companion.rerank": devRerank,
  "companion.turn": devTurn,
  "companion.verify": devVerify,
};

const STOP = new Set(
  "the and for are but not you your with this that from have has had was were will would can could should what which who whom whose why how when where does did into than then them they their there these those about over under also just only very more most some such each other any all its it's our out per via why are is of to in on at by as an a be or if so do no yes".split(
    " ",
  ),
);

export function terms(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9-]*[a-z0-9]|[a-z0-9]/g) ?? []).filter(
    (w) => w.length > 2 && !STOP.has(w),
  );
}

function overlap(query: string[], text: string): number {
  const have = new Set(terms(text));
  return new Set(query.filter((t) => have.has(t))).size;
}

function lastUser(request: ObjectRequest<unknown>): string {
  return [...request.messages].reverse().find((m) => m.role === "user")?.content ?? "";
}

function between(text: string, tag: string): string {
  const m = text.match(new RegExp(`<${tag}>\\n?([\\s\\S]*?)\\n?</${tag}>`));
  return m?.[1]?.trim() ?? "";
}

function devRoute(request: ObjectRequest<unknown>): RouterOutput {
  const message = between(lastUser(request), "latest_message");
  const social = /^(hi|hello|hey|thanks|thank you|ok|okay|cool)\b[\s!.]*$/i.test(message.trim());
  const crisis = /\b(kill myself|suicid|self[- ]harm|end my life|hurt (myself|someone))/i.test(message);
  return {
    intent: crisis
      ? "safety_concern"
      : social
        ? "chit_chat"
        : /\bquiz|test me\b/i.test(message)
          ? "practice_request"
          : "question_about_sources",
    needs_retrieval: !social && !crisis,
    search_queries: social || crisis ? [] : [message],
    concepts: [],
    urgency: "none",
    suggested_stance: "explainer",
    loop_step: "explain",
  };
}

function devRerank(request: ObjectRequest<unknown>) {
  const text = lastUser(request);
  const query = terms(between(text, "question"));
  const scores = [...text.matchAll(/<passage id="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/passage>/g)].map(([, id, body]) => {
    const hits = overlap(query, body!);
    return { id: id!, relevance: hits >= 4 ? 3 : hits >= 2 ? 2 : hits >= 1 ? 1 : 0 };
  });
  return { scores };
}

/** Sentences of a passage. Lines are kept apart, so a heading never joins the sentence after it. */
function sentences(text: string): string[] {
  return text
    .split(/\n+/)
    .flatMap((line) => line.replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-Z0-9“"(])/))
    .map((s) => s.trim())
    .filter((s) => s.length > 20);
}

function devTurn(request: ObjectRequest<unknown>): TurnOutput {
  const userMessage = lastUser(request);
  const instructions = [...request.messages].reverse().find((m) => m.role === "system")?.content ?? "";
  const question = between(userMessage, "question");
  const intent = instructions.match(/Learning intent: (\w+)/)?.[1] ?? "understand";

  if (/^SAFETY:/m.test(instructions)) {
    return {
      segments: [
        {
          text: "I'm really glad you told me. Let's put studying aside for a moment: how you're feeling matters more than any of this.",
          label: "inferred",
          citations: [],
          note: null,
        },
        { text: CRISIS_RESOURCES, label: "background", citations: [], note: null },
      ],
    };
  }

  const query = terms(question);
  const passages = [...userMessage.matchAll(/<source id="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/source>/g)].map(
    ([, ref, body]) => ({
      ref: ref!,
      body: body!,
      score: overlap(query, body!),
    }),
  );
  // A passage matches when it shares at least half of the question's content words (and two or
  // more), so a question the sources don't cover is not answered from a stray shared word.
  const needed = Math.max(2, Math.ceil(new Set(query).size * 0.5));
  const ranked = passages.filter((p) => p.score >= needed).sort((a, b) => b.score - a.score);

  if (ranked.length === 0) {
    return {
      segments: [
        {
          text: "Your sources don't seem to cover this, so I can't answer it from them.",
          label: "uncertain",
          citations: [],
          note: "No passage in this Space matched the question.",
        },
        {
          text: "This is the offline development stand-in, so it has no general knowledge to add. With a model configured, you would get labelled background here.",
          label: "background",
          citations: [],
          note: null,
        },
      ],
    };
  }

  const segments: TurnOutput["segments"] = [];
  const used = new Set<string>();
  for (const passage of ranked.slice(0, 2)) {
    const best = sentences(passage.body)
      .map((s) => ({ s, score: overlap(query, s) }))
      .filter((x) => x.score > 0 && !used.has(x.s))
      .sort((a, b) => b.score - a.score)[0];
    if (!best) continue;
    used.add(best.s);
    segments.push({
      text: segments.length === 0 ? `Your notes put it this way: “${best.s}”` : best.s,
      label: "sourced",
      citations: [passage.ref],
      note: null,
    });
  }
  if (segments.length === 0) {
    segments.push({
      text: sentences(ranked[0]!.body)[0] ?? ranked[0]!.body.slice(0, 200),
      label: "sourced",
      citations: [ranked[0]!.ref],
      note: null,
    });
  }
  segments.push({
    text:
      intent === "answer"
        ? "Want me to check your understanding of this with one quick question?"
        : "Quick check: in your own words, why does this matter?",
    label: "inferred",
    citations: [],
    note: null,
  });
  return { segments };
}

function devVerify(request: ObjectRequest<unknown>): VerifierOutput {
  const text = lastUser(request);
  const results = [
    ...text.matchAll(
      /<claim number="(\d+)">\n([\s\S]*?)\n<\/claim>\n<cited_passages>\n([\s\S]*?)\n?<\/cited_passages>/g,
    ),
  ].map(([, n, claim, cited]) => {
    const claimTerms = [...new Set(terms(claim!))];
    const have = new Set(terms(cited!));
    const ratio = claimTerms.length ? claimTerms.filter((t) => have.has(t)).length / claimTerms.length : 0;
    const supported: "yes" | "partial" | "no" = ratio >= 0.6 ? "yes" : ratio >= 0.3 ? "partial" : "no";
    return {
      claim: Number(n),
      supported,
      reason: supported === "yes" ? "" : "Several words of the claim do not appear in the cited passage.",
    };
  });
  return { results };
}
