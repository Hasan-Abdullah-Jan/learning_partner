import type { PartialSegment, PassageInfo, Segment } from "@lp/ai";

export type TurnStage = "retrieving" | "writing" | "checking" | "verifying";

/** A message as the chat workspace shows it. */
export interface MessageView {
  id: string;
  role: "user" | "companion";
  content: string;
  /** Companion: final or checked segments. */
  segments: Segment[] | null;
  /** Companion: segments still streaming. */
  partial?: PartialSegment[];
  status: "streaming" | "complete" | "stopped" | "error" | "unsent";
  stage?: TurnStage;
  verification: string | null;
  model: string | null;
  degraded?: boolean;
  passages: PassageInfo[];
  error?: string;
}

/** What the evidence panel shows: one passage, or every passage a reply was given. */
export type EvidenceTarget =
  | { kind: "passage"; chunkId: string; sourceId: string; quote: string | null; n?: number }
  | { kind: "message"; messageId: string };
