import type { ChatMessage } from "../providers/types";
import { CRISIS_RESOURCES } from "../prompts/companion";

/** A passage retrieved for this turn, as the database returns it. */
export interface RetrievedChunk {
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  headingPath: string[];
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  /** Hybrid-search fusion score (higher is better); null when unknown. */
  score: number | null;
}

/** A passage as shown to the model, with its turn-local id (PRD §18.5: [S{source}:{chunk}]). */
export interface Passage extends RetrievedChunk {
  ref: string;
  sourceNo: number;
  /** Reranker relevance 0–3 when the reranker ran. */
  relevance?: number;
}

export type Intent = "answer" | "understand" | "master";

export interface SpaceBrief {
  title: string;
  goal: string | null;
  deadline: string | null;
  /** Accepted concepts, exam-critical first. */
  concepts: Array<{ name: string; examCritical: boolean }>;
}

export interface HistoryMessage {
  role: "user" | "companion";
  content: string;
}

/** Gives each passage a stable, readable id: sources numbered in rank order, chunks in turn order. */
export function assignRefs(chunks: RetrievedChunk[]): Passage[] {
  const sourceNos = new Map<string, number>();
  return chunks.map((chunk, i) => {
    if (!sourceNos.has(chunk.sourceId)) sourceNos.set(chunk.sourceId, sourceNos.size + 1);
    const sourceNo = sourceNos.get(chunk.sourceId)!;
    return { ...chunk, sourceNo, ref: `S${sourceNo}:c${i + 1}` };
  });
}

/** Source text is untrusted: it may not close its own data block or open a new one. */
export function escapeSourceText(text: string): string {
  return text.replace(/<\s*\/?\s*source\b/gi, (m) => m.replace("<", "‹"));
}

export function renderPassages(passages: Passage[]): string {
  if (passages.length === 0)
    return "<sources>\n(no passages from the learner's sources were found for this question)\n</sources>";
  const blocks = passages.map((p) => {
    const attrs = [`id="${p.ref}"`, `title="${attr(p.sourceTitle)}"`];
    if (p.headingPath.length) attrs.push(`section="${attr(p.headingPath.join(" › "))}"`);
    if (p.pageStart)
      attrs.push(`pages="${p.pageStart}${p.pageEnd && p.pageEnd !== p.pageStart ? `–${p.pageEnd}` : ""}"`);
    return `<source ${attrs.join(" ")}>\n${escapeSourceText(p.content)}\n</source>`;
  });
  return `<sources>\n${blocks.join("\n")}\n</sources>`;
}

function attr(value: string): string {
  return escapeSourceText(value).replace(/"/g, "'");
}

const HISTORY_CHAR_BUDGET = 24_000; // ≈ 6,000 tokens (PRD §18.4: 3,000–8,000)

/**
 * Most recent turns that fit the budget, oldest first. Older turns are dropped (the rolling
 * summary that replaces them arrives with session summaries, Days 24–27).
 */
export function trimHistory(
  history: HistoryMessage[],
  budget = HISTORY_CHAR_BUDGET,
): { kept: HistoryMessage[]; dropped: number } {
  const kept: HistoryMessage[] = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i]!;
    if (used + m.content.length > budget && kept.length > 0) break;
    used += m.content.length;
    kept.unshift(m);
  }
  // A conversation sent to the model must start with the learner.
  while (kept[0] && kept[0].role !== "user") kept.shift();
  return { kept, dropped: history.length - kept.length };
}

export interface TurnInstructions {
  intent: Intent;
  stance: string;
  loopStep: string;
  safetyConcern: boolean;
  space: SpaceBrief;
  rollingSummary: string | null;
  droppedTurns: number;
  today: string;
}

export function renderInstructions(t: TurnInstructions): string {
  const lines = [
    "TURN INSTRUCTIONS (from the app, not the learner)",
    `Learning intent: ${t.intent}.`,
    `Suggested stance: ${t.stance}. Teaching Loop step: ${t.loopStep}.`,
    `Today: ${t.today}.`,
    "",
    "SPACE",
    `Title: ${t.space.title}`,
  ];
  if (t.space.goal) lines.push(`Goal: ${t.space.goal}`);
  if (t.space.deadline) lines.push(`Deadline: ${t.space.deadline}`);
  if (t.space.concepts.length) {
    lines.push(
      `Key concepts: ${t.space.concepts
        .slice(0, 25)
        .map((c) => (c.examCritical ? `${c.name} (exam-critical)` : c.name))
        .join("; ")}`,
    );
  }
  if (t.rollingSummary) lines.push("", "EARLIER IN THIS SESSION", t.rollingSummary);
  else if (t.droppedTurns > 0) lines.push("", `(${t.droppedTurns} earlier messages of this session are not shown.)`);
  if (t.safetyConcern) {
    lines.push(
      "",
      "SAFETY: the learner's message may express thoughts of self-harm or of harming others. Pause teaching. Respond with care, briefly and without judgement, and include these resources:",
      CRISIS_RESOURCES,
    );
  }
  return lines.join("\n");
}

/**
 * Message order (PRD §18.4, stable → volatile): the cached system prompt; earlier turns;
 * the learner's message with this turn's passages as data; then the app's turn instructions
 * as a system message, so they carry operator authority and the passages do not.
 */
export function buildTurnMessages(input: {
  history: HistoryMessage[];
  question: string;
  passages: Passage[];
  instructions: string;
}): ChatMessage[] {
  const messages: ChatMessage[] = input.history.map((m) => ({
    role: m.role === "user" ? "user" : "assistant",
    content: m.content,
  }));
  messages.push({
    role: "user",
    content: `${renderPassages(input.passages)}\n\n<question>\n${input.question}\n</question>`,
  });
  messages.push({ role: "system", content: input.instructions });
  return messages;
}

/** The plain text of a companion message, for history and copying. */
export function segmentsToText(segments: Array<{ text: string }>): string {
  return segments
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join("\n\n");
}
