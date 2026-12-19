"use server";

import { z } from "zod";
import { requireUserId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const uuid = z.uuid();

export type ActionResult = { ok: true } | { ok: false; message: string };

const FAILED = { ok: false, message: "That didn't work. Please try again." } as const;

export interface PassageView {
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  headingPath: string[];
  pageStart: number | null;
  pageEnd: number | null;
  ordinal: number;
  content: string;
}

/** One passage for the evidence panel (FR-SRC-09). RLS limits it to the learner's own sources. */
export async function getPassage(chunkId: string): Promise<PassageView | null> {
  await requireUserId();
  if (!uuid.safeParse(chunkId).success) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("source_chunks")
    .select("id, source_id, ordinal, content, heading_path, page_start, page_end, source:sources(title)")
    .eq("id", chunkId)
    .maybeSingle();
  if (!data) return null;
  return {
    chunkId: data.id,
    sourceId: data.source_id,
    sourceTitle: data.source?.title ?? "Untitled source",
    headingPath: data.heading_path,
    pageStart: data.page_start,
    pageEnd: data.page_end,
    ordinal: data.ordinal,
    content: data.content,
  };
}

/** FR-CHAT-09 "Save as note": keeps a companion reply, labels and citations included. */
export async function saveNote(spaceId: string, messageId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!uuid.safeParse(spaceId).success || !uuid.safeParse(messageId).success) return FAILED;
  const supabase = await createClient();
  const { data: message } = await supabase
    .from("messages")
    .select("id, content, segments, session:sessions(id, space_id, title)")
    .eq("id", messageId)
    .eq("role", "companion")
    .maybeSingle();
  if (!message || message.session?.space_id !== spaceId) return FAILED;

  const firstLine =
    message.content
      .replace(/[#*_>`]/g, "")
      .trim()
      .split("\n")[0] ?? "";
  const title = (message.session.title || firstLine || "Note").slice(0, 120);
  const { error } = await supabase.from("artifacts").insert({
    user_id: userId,
    space_id: spaceId,
    kind: "note",
    title,
    content: { text: message.content, segments: message.segments ?? [], sessionId: message.session.id },
    created_from_message_id: message.id,
  });
  return error ? FAILED : { ok: true };
}

const REASONS = ["incorrect", "not_in_sources", "bad_citation", "unclear", "other"] as const;
export type WrongReason = (typeof REASONS)[number];

/** FR-CHAT-09 / FR-OPS-06 "This is wrong": goes to the review queue with the learner's reason. */
export async function reportWrong(messageId: string, reason: WrongReason, note: string): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!uuid.safeParse(messageId).success || !REASONS.includes(reason)) return FAILED;
  const supabase = await createClient();
  const { error } = await supabase.from("feedback").insert({
    user_id: userId,
    message_id: messageId,
    kind: "wrong",
    reason,
    note: note.trim().slice(0, 2000) || null,
  });
  return error ? FAILED : { ok: true };
}

/** Deletes a session and its messages (the learner's own data, FR-PRIV). */
export async function deleteSession(sessionId: string): Promise<ActionResult> {
  await requireUserId();
  if (!uuid.safeParse(sessionId).success) return FAILED;
  const supabase = await createClient();
  const { error } = await supabase.from("sessions").delete().eq("id", sessionId);
  return error ? FAILED : { ok: true };
}
