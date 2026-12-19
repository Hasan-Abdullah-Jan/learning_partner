"use client";

import { LEARNING_INTENTS, LEARNING_INTENT_LABELS, type LearningIntent } from "@lp/shared";
import { ArrowUp, Info, Plus, Square } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { LABELS } from "@/lib/companion/labels";
import type { ChatEvent, ChatRequest } from "@/lib/companion/protocol";
import type { EvidenceTarget, MessageView } from "@/lib/companion/view";
import { cn } from "@/lib/utils";
import { EvidencePanel } from "./evidence-panel";
import { CompanionMessage, UserMessage } from "./message";

export interface SessionSummary {
  id: string;
  title: string | null;
  lastMessageAt: string;
}

const EXPLAIN_DIFFERENTLY = "Explain that differently: use another angle or a concrete example.";

/** The chat workspace (PRD §12.3, FR-CHAT-01..12): sessions, conversation, composer, evidence. */
export function ChatWorkspace({
  space,
  initialIntent,
  initialSessionId,
  initialMessages,
  sessions: initialSessions,
  hasSources,
  aiReady,
}: {
  space: { id: string; title: string };
  initialIntent: LearningIntent;
  initialSessionId: string | null;
  initialMessages: MessageView[];
  sessions: SessionSummary[];
  hasSources: boolean;
  aiReady: boolean;
}) {
  const [sessionId, setSessionId] = useState(initialSessionId);
  const [sessions, setSessions] = useState(initialSessions);
  const [messages, setMessages] = useState(initialMessages);
  const [intent, setIntent] = useState<LearningIntent>(initialIntent);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [evidence, setEvidence] = useState<EvidenceTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(true);

  // Follow the reply as it streams, unless the learner has scrolled up to read.
  useEffect(() => {
    const onScroll = () => {
      followRef.current = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (followRef.current) endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const updateMessage = useCallback((id: string, patch: (m: MessageView) => Partial<MessageView>) => {
    setMessages((all) => all.map((m) => (m.id === id ? { ...m, ...patch(m) } : m)));
  }, []);

  const runTurn = useCallback(
    async (action: ChatRequest["action"], text?: string) => {
      if (busy) return;
      setNotice(null);
      setBusy(true);
      const replyId = `pending-reply-${Date.now()}`;
      const userTempId = `pending-user-${Date.now()}`;
      const placeholder: MessageView = {
        id: replyId,
        role: "companion",
        content: "",
        segments: null,
        partial: [],
        status: "streaming",
        stage: "retrieving",
        verification: null,
        model: null,
        passages: [],
      };

      setMessages((all) => {
        let next = [...all];
        if (action === "send") {
          next.push({
            id: userTempId,
            role: "user",
            content: text!,
            segments: null,
            status: "complete",
            verification: null,
            model: null,
            passages: [],
          });
        } else {
          // Regenerate and edit answer the latest learner message again: drop replies after it.
          const lastUser = next.findLastIndex((m) => m.role === "user");
          next = next.slice(0, lastUser + 1);
          if (action === "edit" && lastUser >= 0) next[lastUser] = { ...next[lastUser]!, content: text! };
        }
        next.push(placeholder);
        return next;
      });

      const controller = new AbortController();
      abortRef.current = controller;
      let currentReplyId = replyId;
      let started = false;

      const body: ChatRequest = { spaceId: space.id, sessionId: sessionId ?? undefined, intent, action, message: text };
      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!response.ok || !response.body) {
          const error = (await response.json().catch(() => null)) as Extract<ChatEvent, { type: "error" }> | null;
          throw new TurnError(error?.message ?? "Something went wrong. Please try again.", false);
        }
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          let newline: number;
          while ((newline = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (!line) continue;
            const event = JSON.parse(line) as ChatEvent;
            switch (event.type) {
              case "start": {
                started = true;
                const { messageId, userMessageId } = event;
                setMessages((all) =>
                  all.map((m) => {
                    if (m.id === replyId) return { ...m, id: messageId };
                    if (
                      m.id === userTempId ||
                      (action !== "send" && m.role === "user" && m === all.findLast((x) => x.role === "user"))
                    )
                      return { ...m, id: userMessageId, content: event.question };
                    return m;
                  }),
                );
                currentReplyId = messageId;
                if (!sessionId) {
                  setSessionId(event.sessionId);
                  setSessions((list) => [
                    { id: event.sessionId, title: event.sessionTitle, lastMessageAt: new Date().toISOString() },
                    ...list,
                  ]);
                  window.history.replaceState(null, "", `/spaces/${space.id}/chat?s=${event.sessionId}`);
                }
                break;
              }
              case "stage":
                updateMessage(currentReplyId, () => ({ stage: event.stage }));
                break;
              case "passages":
                updateMessage(currentReplyId, () => ({ passages: event.passages }));
                break;
              case "partial":
                updateMessage(currentReplyId, () => ({ partial: event.segments }));
                break;
              case "restart":
                updateMessage(currentReplyId, () => ({ partial: [] }));
                break;
              case "checked":
              case "verified":
                updateMessage(currentReplyId, () => ({ segments: event.segments }));
                break;
              case "done":
                updateMessage(currentReplyId, () => ({
                  segments: event.segments,
                  passages: event.passages,
                  partial: undefined,
                  status: event.status,
                  verification: event.verification,
                  model: event.model || null,
                  degraded: event.degraded,
                  content: event.segments.map((s) => s.text).join("\n\n"),
                }));
                break;
              case "error":
                throw new TurnError(event.message, true);
            }
          }
        }
      } catch (error) {
        if (controller.signal.aborted) {
          // Stop: the server saves what was written so far; show the same here.
          updateMessage(currentReplyId, (m) => ({
            status: m.partial?.length || m.segments?.length ? "stopped" : "error",
            error: "Stopped before the reply began.",
          }));
        } else if (error instanceof TurnError && !started && action === "send") {
          // Nothing was saved: give the learner their text back.
          setMessages((all) =>
            all
              .filter((m) => m.id !== currentReplyId)
              .map((m) => (m.id === userTempId ? { ...m, status: "unsent" } : m)),
          );
          setDraft(text ?? "");
          setNotice(error.message);
        } else {
          const message =
            error instanceof TurnError ? error.message : "The connection dropped. Your message is saved: try again.";
          updateMessage(currentReplyId, () => ({ status: "error", error: message }));
        }
      } finally {
        abortRef.current = null;
        setBusy(false);
        setSessions((list) =>
          list.map((s) => (s.id === sessionId ? { ...s, lastMessageAt: new Date().toISOString() } : s)),
        );
      }
    },
    [busy, intent, sessionId, space.id, updateMessage],
  );

  const send = () => {
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    setMessages((all) => all.filter((m) => m.status !== "unsent"));
    void runTurn("send", text);
  };

  const lastUserIndex = messages.findLastIndex((m) => m.role === "user");
  const lastCompanionIndex = messages.findLastIndex((m) => m.role === "companion");

  return (
    <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)_20rem]">
      <SessionsList spaceId={space.id} sessions={sessions} currentId={sessionId} />

      <section aria-label="Conversation" className="flex min-h-[60vh] flex-col">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-semibold tracking-tight">
            {sessions.find((s) => s.id === sessionId)?.title ?? "New session"}
          </h1>
          <LabelLegend />
        </div>

        {!aiReady && (
          <p role="alert" className="mb-4 rounded-lg bg-muted px-3 py-2 text-sm">
            The AI isn&apos;t set up on this server yet, so the companion can&apos;t answer. An administrator needs to
            add the model keys (docs/SETUP.md).
          </p>
        )}
        {aiReady && !hasSources && (
          <p className="mb-4 rounded-lg bg-muted px-3 py-2 text-sm">
            This Space has no ready sources yet, so answers can&apos;t cite anything.{" "}
            <Link href={`/spaces/${space.id}`} className="text-primary underline">
              Add sources
            </Link>{" "}
            to get answers grounded in your material.
          </p>
        )}

        <ol className="flex-1 space-y-6">
          {messages.length === 0 && (
            <li className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">
              Ask anything about {space.title}. Answers cite the passages they come from, and every claim is labelled so
              you can see what comes from your sources and what doesn&apos;t.
            </li>
          )}
          {messages.map((m, i) => (
            <li key={m.id}>
              {m.role === "user" ? (
                <UserMessage
                  message={m}
                  canEdit={i === lastUserIndex && !busy && aiReady}
                  onEdit={(t) => void runTurn("edit", t)}
                />
              ) : (
                <CompanionMessage
                  message={m}
                  spaceId={space.id}
                  isLast={i === lastCompanionIndex && i === messages.length - 1}
                  busy={busy || !aiReady}
                  onEvidence={setEvidence}
                  onRegenerate={() => void runTurn("regenerate")}
                  onExplainDifferently={() => void runTurn("send", EXPLAIN_DIFFERENTLY)}
                />
              )}
            </li>
          ))}
        </ol>
        <div ref={endRef} />

        <form
          className="sticky bottom-0 mt-6 space-y-2 border-t border-border bg-background pb-4 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          {notice && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm">
              {notice}
            </p>
          )}
          <IntentDial value={intent} onChange={setIntent} disabled={busy} />
          <div className="flex items-end gap-2">
            <label htmlFor="composer" className="sr-only">
              Message
            </label>
            <textarea
              id="composer"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
              rows={Math.min(8, Math.max(1, draft.split("\n").length))}
              maxLength={8000}
              placeholder={aiReady ? "Ask about your sources…" : "The companion is not available"}
              disabled={!aiReady}
              className="min-h-11 flex-1 resize-none rounded-xl border border-border bg-card px-3 py-2.5 text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            />
            {busy ? (
              <Button type="button" variant="outline" className="h-11" onClick={() => abortRef.current?.abort()}>
                <Square aria-hidden /> Stop
              </Button>
            ) : (
              <Button type="submit" className="h-11" disabled={!draft.trim() || !aiReady}>
                <ArrowUp aria-hidden /> Send
              </Button>
            )}
          </div>
        </form>
      </section>

      <div className="lg:order-none">
        {evidence ? (
          <EvidencePanel
            target={evidence}
            spaceId={space.id}
            messages={messages}
            onSelect={setEvidence}
            onClose={() => setEvidence(null)}
          />
        ) : (
          <p className="hidden text-sm text-muted-foreground lg:block">
            Select a citation like <span className="text-primary">[1]</span> to see the passage it comes from.
          </p>
        )}
      </div>
    </div>
  );
}

class TurnError extends Error {
  constructor(
    message: string,
    readonly saved: boolean,
  ) {
    super(message);
  }
}

function IntentDial({
  value,
  onChange,
  disabled,
}: {
  value: LearningIntent;
  onChange: (v: LearningIntent) => void;
  disabled: boolean;
}) {
  return (
    <fieldset className="flex flex-wrap items-center gap-2" disabled={disabled}>
      <legend className="sr-only">How should the companion help?</legend>
      <div className="inline-flex rounded-lg border border-border bg-muted p-0.5">
        {LEARNING_INTENTS.map((i) => (
          <label
            key={i}
            className={cn(
              "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
              value === i && "bg-card text-foreground shadow-sm",
            )}
          >
            <input
              type="radio"
              name="intent"
              value={i}
              checked={value === i}
              onChange={() => onChange(i)}
              className="sr-only"
            />
            {LEARNING_INTENT_LABELS[i]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function LabelLegend() {
  return (
    <details className="relative text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-1 text-muted-foreground hover:text-foreground">
        <Info className="size-4" aria-hidden /> What the labels mean
      </summary>
      <div className="absolute right-0 z-20 mt-2 w-80 space-y-2 rounded-xl border border-border bg-card p-3 shadow-lg">
        {Object.values(LABELS).map((l) => (
          <p key={l.name} className="flex gap-2">
            <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", l.dot)} aria-hidden />
            <span>
              <span className={cn("font-medium", l.text)}>{l.name}.</span> {l.description}
            </span>
          </p>
        ))}
      </div>
    </details>
  );
}

function SessionsList({
  spaceId,
  sessions,
  currentId,
}: {
  spaceId: string;
  sessions: SessionSummary[];
  currentId: string | null;
}) {
  const list = (
    <ul className="space-y-0.5">
      {sessions.map((s) => (
        <li key={s.id}>
          <Link
            href={`/spaces/${spaceId}/chat?s=${s.id}`}
            aria-current={s.id === currentId ? "page" : undefined}
            className={cn(
              "block truncate rounded-lg px-2 py-1.5 text-sm hover:bg-muted",
              s.id === currentId && "bg-muted font-medium",
            )}
          >
            {s.title || "Untitled session"}
          </Link>
        </li>
      ))}
    </ul>
  );
  return (
    <nav aria-label="Sessions" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Link href={`/spaces/${spaceId}`} className="text-sm text-primary hover:underline">
          ← Space
        </Link>
        <Button asChild variant="outline" size="sm">
          <Link href={`/spaces/${spaceId}/chat`}>
            <Plus aria-hidden /> New
          </Link>
        </Button>
      </div>
      {sessions.length > 0 && (
        <>
          <details className="lg:hidden">
            <summary className="cursor-pointer text-sm text-muted-foreground">
              Past sessions ({sessions.length})
            </summary>
            <div className="mt-2">{list}</div>
          </details>
          <div className="hidden lg:block">
            <h2 className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sessions</h2>
            {list}
          </div>
        </>
      )}
    </nav>
  );
}
