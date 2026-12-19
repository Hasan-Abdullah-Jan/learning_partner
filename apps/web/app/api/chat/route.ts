import {
  AiAbortedError,
  AiNotConfiguredError,
  BudgetExceededError,
  runTurn,
  segmentsToText,
  stoppedSegments,
  type HistoryMessage,
  type PartialSegment,
  type PassageInfo,
  type Segment,
  type TurnResult,
} from "@lp/ai";
import { z } from "zod";
import { gatewayForLearner, searchForSpace, sessionTitle } from "@/lib/companion/server";
import type { ChatErrorCode, ChatEvent, StoredRetrieval } from "@/lib/companion/protocol";
import type { Json } from "@/lib/database.types";
import { createClient } from "@/lib/supabase/server";

const MAX_MESSAGE = 8000;

const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("send"),
    spaceId: z.uuid(),
    sessionId: z.uuid().optional(),
    intent: z.enum(["answer", "understand", "master"]),
    message: z.string().trim().min(1).max(MAX_MESSAGE),
  }),
  z.object({
    action: z.literal("regenerate"),
    spaceId: z.uuid(),
    sessionId: z.uuid(),
    intent: z.enum(["answer", "understand", "master"]),
  }),
  z.object({
    action: z.literal("edit"),
    spaceId: z.uuid(),
    sessionId: z.uuid(),
    intent: z.enum(["answer", "understand", "master"]),
    message: z.string().trim().min(1).max(MAX_MESSAGE),
  }),
]);

const FRIENDLY: Record<ChatErrorCode, string> = {
  budget:
    "You've reached today's AI allowance, so I can't answer more questions until tomorrow (UTC). Your sources, notes and sessions are all still here.",
  not_configured:
    "The AI isn't set up on this server yet. An administrator needs to add the model keys (see docs/SETUP.md).",
  invalid: "That request didn't look right. Please try again.",
  failed: "Something went wrong while answering. Your message is saved: try again in a moment.",
};

function json(status: number, code: ChatErrorCode, message = FRIENDLY[code]) {
  return Response.json({ type: "error", code, message } satisfies ChatEvent, { status });
}

/**
 * The Companion (FR-CHAT-01..03, FR-EVID-01..03): one turn, streamed as NDJSON events.
 * The learner's message is saved first; the reply is saved once its citations are checked,
 * then updated with the Citation Verifier's result. Stop saves what was written so far.
 */
export async function POST(request: Request) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, "invalid");
  const input = parsed.data;

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId)
    return Response.json({ type: "error", code: "invalid", message: "Please sign in again." }, { status: 401 });

  const { data: space, error: spaceError } = await supabase
    .from("spaces")
    .select("id, title, goal, deadline, is_general")
    .eq("id", input.spaceId)
    .maybeSingle();
  if (spaceError) return json(500, "failed");
  if (!space) return json(404, "invalid", "That Space wasn't found.");

  const gateway = gatewayForLearner(supabase);
  if (!gateway.canRun("companion.turn")) return json(503, "not_configured");
  const budget = await gateway.budgetStatus(userId).catch(() => null);
  if (budget?.exhausted) return json(429, "budget");

  // --- The session and the learner's message -------------------------------------------
  let sessionId = input.sessionId;
  let title: string;
  if (!sessionId) {
    const { data: session, error } = await supabase
      .from("sessions")
      .insert({
        user_id: userId,
        space_id: space.id,
        intent: input.intent,
        title: sessionTitle("message" in input ? input.message : ""),
      })
      .select("id, title")
      .single();
    if (error) return json(500, "failed");
    sessionId = session.id;
    title = session.title ?? "";
  } else {
    const { data: session, error } = await supabase
      .from("sessions")
      .select("id, title")
      .eq("id", sessionId)
      .eq("space_id", space.id)
      .maybeSingle();
    if (error) return json(500, "failed");
    if (!session) return json(404, "invalid", "That session wasn't found.");
    title = session.title ?? "";
    await supabase.from("sessions").update({ intent: input.intent }).eq("id", sessionId);
  }

  let userMessage: { id: string; content: string };
  if (input.action === "send") {
    const { data, error } = await supabase
      .from("messages")
      .insert({ user_id: userId, session_id: sessionId, role: "user", content: input.message, intent: input.intent })
      .select("id, content")
      .single();
    if (error) return json(500, "failed");
    userMessage = data;
  } else {
    const { data, error } = await supabase.rpc("supersede_last_turn", {
      p_session_id: sessionId,
      ...(input.action === "edit" ? { p_new_content: input.message } : {}),
    });
    if (error || !data?.[0]) return json(409, "invalid", "There's no message to answer again.");
    userMessage = { id: data[0].message_id, content: data[0].content };
  }

  // --- Context: history, Space brief, whether there are sources -------------------------
  const [historyResult, conceptsResult, sourcesResult, sessionResult] = await Promise.all([
    supabase
      .from("messages")
      .select("id, role, content")
      .eq("session_id", sessionId)
      .is("superseded_at", null)
      .in("role", ["user", "companion"])
      .order("created_at")
      .limit(200),
    supabase
      .from("concepts")
      .select("name, exam_critical")
      .eq("space_id", space.id)
      .eq("status", "accepted")
      .is("merged_into", null)
      .order("importance", { ascending: false })
      .limit(40),
    supabase
      .from("sources")
      .select("id", { count: "exact", head: true })
      .eq("space_id", space.id)
      .eq("status", "ready"),
    supabase.from("sessions").select("rolling_summary").eq("id", sessionId).single(),
  ]);
  if (historyResult.error || conceptsResult.error || sourcesResult.error) return json(500, "failed");
  const history: HistoryMessage[] = historyResult.data
    .filter((m) => m.id !== userMessage.id)
    .map((m) => ({ role: m.role === "user" ? ("user" as const) : ("companion" as const), content: m.content }));

  const messageId = crypto.randomUUID();
  const encoder = new TextEncoder();
  const signal = request.signal;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: ChatEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          open = false; // the browser went away; keep going so the reply is still saved
        }
      };

      send({
        type: "start",
        sessionId: sessionId!,
        sessionTitle: title,
        userMessageId: userMessage.id,
        messageId,
        question: userMessage.content,
      });

      let passages: PassageInfo[] = [];
      let partial: PartialSegment[] = [];
      let saved: Promise<string | null> | null = null;

      const save = async (
        segments: Segment[],
        extra: { status: "complete" | "stopped"; verification: string; retrieval: StoredRetrieval },
      ): Promise<string | null> => {
        const { error } = await supabase.rpc("save_companion_message", {
          p_session_id: sessionId!,
          p_message_id: messageId,
          p_content: segmentsToText(segments),
          p_segments: segments as unknown as Json,
          p_retrieval: extra.retrieval as unknown as Json,
          p_citations: citationRows(segments),
          p_intent: input.intent,
          p_stance: "",
          p_status: extra.status,
          p_verification: extra.verification,
          p_prompt_version: "",
          p_model: "",
          p_model_tier: "",
        });
        return error ? error.message : null;
      };

      try {
        const result: TurnResult = await runTurn(
          { gateway, search: searchForSpace(supabase, space.id) },
          {
            userId,
            question: userMessage.content,
            intent: input.intent,
            history,
            space: {
              title: space.title,
              goal: space.is_general ? null : space.goal,
              deadline: space.deadline,
              concepts: conceptsResult.data.map((c) => ({ name: c.name, examCritical: c.exam_critical })),
            },
            rollingSummary: sessionResult.data?.rolling_summary ?? null,
            hasSources: (sourcesResult.count ?? 0) > 0,
            today: new Date().toISOString().slice(0, 10),
          },
          (event) => {
            if (event.type === "passages") passages = event.passages;
            if (event.type === "partial") partial = event.segments;
            if (event.type === "restart") partial = [];
            if (event.type === "checked") {
              // Save as soon as the deterministic checks pass, so a closed tab keeps the reply.
              const pending = event.segments.some((s) => s.verification === "pending");
              saved = save(event.segments, {
                status: "complete",
                verification: pending ? "pending" : "done",
                retrieval: { passages },
              });
            }
            send(event);
          },
          signal,
        );

        const retrieval: StoredRetrieval = {
          passages: result.passages,
          route: result.route
            ? { intent: result.route.intent, stance: result.route.suggested_stance, loopStep: result.route.loop_step }
            : null,
          unknownRefs: result.unknownRefs,
          reranked: result.reranked,
          degraded: result.degraded,
          timings: result.timings,
        };
        const saveError = await (saved ?? Promise.resolve("not saved"));
        if (saveError) throw new Error(`Could not save the reply: ${saveError}`);
        // The first save had no verifier result or model details: write them now.
        const { error: updateError } = await supabase.rpc("update_message_verification", {
          p_message_id: messageId,
          p_segments: result.segments as unknown as Json,
          p_verification: result.verification,
          p_citations: citationRows(result.segments),
          p_retrieval: retrieval as unknown as Json,
          p_stance: result.route?.suggested_stance ?? "explainer",
          p_prompt_version: result.promptVersion,
          p_model: result.model,
          p_model_tier: result.tier,
        });
        if (updateError) throw new Error(`Could not save the reply's verification: ${updateError.message}`);

        send({
          type: "done",
          messageId,
          status: "complete",
          verification: result.verification,
          model: result.model,
          degraded: result.degraded,
          segments: result.segments,
          passages: result.passages,
        });
      } catch (error) {
        if (error instanceof AiAbortedError || (signal.aborted && !saved)) {
          const segments = stoppedSegments(partial, passages);
          if (segments.length) {
            await save(segments, {
              status: "stopped",
              verification: "unavailable",
              retrieval: { passages },
            });
          }
          send({
            type: "done",
            messageId,
            status: "stopped",
            verification: "unavailable",
            model: "",
            degraded: false,
            segments,
            passages,
          });
        } else {
          const code: ChatErrorCode =
            error instanceof BudgetExceededError
              ? "budget"
              : error instanceof AiNotConfiguredError
                ? "not_configured"
                : "failed";
          console.error("chat turn failed", error instanceof Error ? error.message : error);
          send({ type: "error", code, message: FRIENDLY[code] });
        }
      } finally {
        await supabase.from("sessions").update({ last_message_at: new Date().toISOString() }).eq("id", sessionId!);
        if (open) {
          open = false;
          try {
            controller.close();
          } catch {
            // already closed by the browser
          }
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}

/** message_citations rows: one per cited passage per segment, with the verifier's result. */
function citationRows(segments: Segment[]): Json {
  return segments.flatMap((s, i) =>
    s.citations.map((c) => ({
      chunk_id: c.chunkId,
      segment_index: i,
      verified: s.verification === "unavailable" || s.verification === null ? null : s.verification,
    })),
  );
}
