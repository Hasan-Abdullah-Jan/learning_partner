import type { PassageInfo, Segment, TurnEvent } from "@lp/ai";

/** The /api/chat request body. */
export interface ChatRequest {
  spaceId: string;
  /** Omit to start a new session. */
  sessionId?: string;
  intent: "answer" | "understand" | "master";
  /** send: a new message; regenerate: answer the last message again; edit: replace the last message. */
  action: "send" | "regenerate" | "edit";
  message?: string;
}

export type ChatErrorCode = "budget" | "not_configured" | "invalid" | "failed";

/** One line of the /api/chat response (NDJSON). */
export type ChatEvent =
  | {
      type: "start";
      sessionId: string;
      sessionTitle: string;
      userMessageId: string;
      messageId: string;
      question: string;
    }
  | TurnEvent
  | {
      type: "done";
      messageId: string;
      status: "complete" | "stopped";
      verification: "done" | "unavailable";
      model: string;
      degraded: boolean;
      segments: Segment[];
      passages: PassageInfo[];
    }
  | { type: "error"; code: ChatErrorCode; message: string };

/** What a stored companion message keeps in messages.retrieval. */
export interface StoredRetrieval {
  passages: PassageInfo[];
  route?: { intent: string; stance: string; loopStep: string } | null;
  unknownRefs?: string[];
  reranked?: boolean;
  degraded?: boolean;
  timings?: Record<string, number>;
}
