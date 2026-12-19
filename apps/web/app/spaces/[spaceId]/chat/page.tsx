import type { Segment } from "@lp/ai";
import { DEFAULT_LEARNING_INTENT, LEARNING_INTENTS, type LearningIntent } from "@lp/shared";
import type { Metadata } from "next";
import { Suspense } from "react";
import { z } from "zod";
import { AppHeader } from "@/components/app-header";
import { gatewayForLearner } from "@/lib/companion/server";
import type { StoredRetrieval } from "@/lib/companion/protocol";
import type { MessageView } from "@/lib/companion/view";
import { requireSpace } from "@/lib/spaces";
import { ChatWorkspace } from "./chat-workspace";

export const metadata: Metadata = { title: "Ask" };

/** The Companion workspace for one Space (PRD §12.3): ?s=<session id> opens a past session. */
export default function ChatPage({ params, searchParams }: PageProps<"/spaces/[spaceId]/chat">) {
  return (
    <div className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
      <AppHeader />
      <Suspense
        fallback={<div aria-busy="true" aria-label="Loading" className="h-96 animate-pulse rounded-xl bg-muted" />}
      >
        <Chat params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Chat({
  params,
  searchParams,
}: {
  params: PageProps<"/spaces/[spaceId]/chat">["params"];
  searchParams: PageProps<"/spaces/[spaceId]/chat">["searchParams"];
}) {
  const { spaceId } = await params;
  const { s } = await searchParams;
  const { profile, space, supabase } = await requireSpace(spaceId, `/spaces/${spaceId}/chat`);
  const requested = typeof s === "string" && z.uuid().safeParse(s).success ? s : null;

  const [sessionsResult, sourcesResult, sessionResult, messagesResult] = await Promise.all([
    supabase
      .from("sessions")
      .select("id, title, last_message_at")
      .eq("space_id", space.id)
      .order("last_message_at", { ascending: false })
      .limit(50),
    supabase
      .from("sources")
      .select("id", { count: "exact", head: true })
      .eq("space_id", space.id)
      .eq("status", "ready"),
    requested
      ? supabase.from("sessions").select("id, intent").eq("id", requested).eq("space_id", space.id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    requested
      ? supabase
          .from("messages")
          .select("id, role, content, segments, status, verification, model, retrieval")
          .eq("session_id", requested)
          .is("superseded_at", null)
          .in("role", ["user", "companion"])
          .order("created_at")
          .limit(400)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (sessionsResult.error) throw new Error(`Could not load sessions: ${sessionsResult.error.message}`);
  if (messagesResult.error) throw new Error(`Could not load messages: ${messagesResult.error.message}`);
  const session = sessionResult.data;

  const messages: MessageView[] = session
    ? (messagesResult.data ?? []).map((m) => {
        const retrieval = (m.retrieval ?? null) as StoredRetrieval | null;
        return {
          id: m.id,
          role: m.role === "user" ? "user" : "companion",
          content: m.content,
          segments: (m.segments as Segment[] | null) ?? null,
          status: m.status === "stopped" ? "stopped" : m.status === "error" ? "error" : "complete",
          verification: m.verification,
          model: m.model || null,
          degraded: retrieval?.degraded ?? false,
          passages: retrieval?.passages ?? [],
          error: m.status === "error" ? "This reply failed." : undefined,
        };
      })
    : [];

  const isIntent = (v: unknown): v is LearningIntent => LEARNING_INTENTS.includes(v as LearningIntent);
  const intent =
    [session?.intent, space.default_intent, profile.default_intent].find(isIntent) ?? DEFAULT_LEARNING_INTENT;

  return (
    <ChatWorkspace
      key={session?.id ?? "new"}
      space={{ id: space.id, title: space.title }}
      initialIntent={intent}
      initialSessionId={session?.id ?? null}
      initialMessages={messages}
      sessions={sessionsResult.data.map((x) => ({ id: x.id, title: x.title, lastMessageAt: x.last_message_at }))}
      hasSources={(sourcesResult.count ?? 0) > 0}
      aiReady={gatewayForLearner(supabase).canRun("companion.turn")}
    />
  );
}
