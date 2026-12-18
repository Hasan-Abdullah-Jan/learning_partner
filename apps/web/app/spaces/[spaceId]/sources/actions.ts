"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  FILE_KINDS,
  MAX_FILE_BYTES,
  MAX_PASTE_CHARS,
  QUOTA_MESSAGES,
  kindFromFileName,
  safeFileName,
  titleFromFileName,
  type FileKind,
} from "@lp/shared";
import { requireUserId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const BUCKET = "sources";
const uuid = z.uuid();

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; message: string };

function quotaMessage(raw: string | undefined): string {
  for (const [code, message] of Object.entries(QUOTA_MESSAGES)) if (raw?.includes(code)) return message;
  return "We couldn't add this source. Please try again.";
}

async function quotaCheck(supabase: Awaited<ReturnType<typeof createClient>>, bytes: number): Promise<string | null> {
  const { data, error } = await supabase.rpc("source_quota").single();
  if (error) throw new Error(`Could not read quota: ${error.message}`);
  if (bytes > data.file_bytes_limit) return QUOTA_MESSAGES["quota:file_too_large"]!;
  if (data.source_count >= data.source_limit) return QUOTA_MESSAGES["quota:too_many_sources"]!;
  if (data.bytes_used + bytes > data.bytes_limit) return QUOTA_MESSAGES["quota:storage_full"]!;
  return null;
}

export interface PreparedUpload {
  sourceId: string;
  path: string;
  signedUrl: string;
  contentType: string;
  kind: FileKind;
}

/**
 * Step 1 of an upload (FR-SRC-01, FR-SRC-12): checks type, size and quota, then returns a
 * short-lived signed URL so the browser sends the file straight to storage.
 */
export async function prepareUpload(
  spaceId: string,
  file: { name: string; size: number },
): Promise<ActionResult<{ upload: PreparedUpload }>> {
  const userId = await requireUserId();
  if (!uuid.safeParse(spaceId).success) return { ok: false, message: "This Space doesn't exist." };
  const kind = kindFromFileName(file.name);
  if (!kind)
    return {
      ok: false,
      message: "Only PDF, Word (.docx), Markdown and text files can be added.",
    };
  if (file.size <= 0) return { ok: false, message: "This file is empty." };
  if (file.size > MAX_FILE_BYTES) return { ok: false, message: QUOTA_MESSAGES["quota:file_too_large"]! };

  const supabase = await createClient();
  const { data: space } = await supabase.from("spaces").select("id").eq("id", spaceId).maybeSingle();
  if (!space) return { ok: false, message: "This Space doesn't exist." };
  const quota = await quotaCheck(supabase, file.size);
  if (quota) return { ok: false, message: quota };

  const sourceId = randomUUID();
  const path = `${userId}/${sourceId}/${safeFileName(file.name)}`;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error)
    return {
      ok: false,
      message: "We couldn't start the upload. Please try again.",
    };
  return {
    ok: true,
    upload: {
      sourceId,
      path: data.path,
      signedUrl: data.signedUrl,
      contentType: FILE_KINDS[kind].mime,
      kind,
    },
  };
}

/**
 * Step 2: after the browser's upload, confirms the object exists, reads its real size and
 * registers the source. Registering queues ingestion in the same transaction.
 */
export async function finalizeUpload(
  spaceId: string,
  upload: { sourceId: string; path: string; fileName: string },
): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!uuid.safeParse(spaceId).success || !uuid.safeParse(upload.sourceId).success) {
    return { ok: false, message: "This upload is not valid." };
  }
  const folder = `${userId}/${upload.sourceId}`;
  const name = upload.path.slice(folder.length + 1);
  const kind = kindFromFileName(upload.fileName);
  if (!upload.path.startsWith(`${folder}/`) || !name || name.includes("/") || !kind) {
    return { ok: false, message: "This upload is not valid." };
  }

  const supabase = await createClient();
  const { data: objects, error: listError } = await supabase.storage.from(BUCKET).list(folder, { limit: 10 });
  const object = objects?.find((o) => o.name === name);
  if (listError || !object)
    return {
      ok: false,
      message: "The upload didn't finish. Please try again.",
    };
  const size = Number(object.metadata?.size ?? 0);

  const { error } = await supabase.rpc("register_source", {
    p_source_id: upload.sourceId,
    p_space_id: spaceId,
    p_kind: kind,
    p_title: titleFromFileName(upload.fileName),
    p_storage_path: upload.path,
    p_mime_type: FILE_KINDS[kind].mime,
    p_size_bytes: size,
  });
  if (error) {
    await supabase.storage.from(BUCKET).remove([upload.path]);
    return { ok: false, message: quotaMessage(error.message) };
  }
  revalidatePath(`/spaces/${spaceId}`);
  return { ok: true };
}

const pasteSchema = z.object({
  title: z.string().trim().min(1, "Give it a title.").max(300),
  text: z
    .string()
    .trim()
    .min(20, "Paste at least a few sentences.")
    .max(MAX_PASTE_CHARS, `Pasted text can be up to ${MAX_PASTE_CHARS.toLocaleString("en")} characters.`),
  format: z.enum(["markdown", "text"]),
});

export interface PasteState {
  status: "idle" | "error" | "saved";
  message?: string;
  fieldErrors?: Partial<Record<"title" | "text", string>>;
}

/** FR-SRC-02: pasted text becomes a source like any file (stored, then ingested). */
export async function addPastedText(spaceId: string, _prev: PasteState, formData: FormData): Promise<PasteState> {
  const userId = await requireUserId();
  const parsed = pasteSchema.safeParse({
    title: formData.get("title") ?? "",
    text: formData.get("text") ?? "",
    format: formData.get("format") ?? "text",
  });
  if (!parsed.success) {
    const fieldErrors: PasteState["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as "title" | "text";
      fieldErrors[key] ??= issue.message;
    }
    return { status: "error", fieldErrors };
  }
  if (!uuid.safeParse(spaceId).success) return { status: "error", message: "This Space doesn't exist." };
  const { title, text, format } = parsed.data;
  const bytes = new TextEncoder().encode(text);

  const supabase = await createClient();
  const quota = await quotaCheck(supabase, bytes.byteLength);
  if (quota) return { status: "error", message: quota };

  const sourceId = randomUUID();
  const path = `${userId}/${sourceId}/pasted.${format === "markdown" ? "md" : "txt"}`;
  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, bytes, {
    contentType: `${FILE_KINDS[format].mime};charset=utf-8`,
  });
  if (uploadError)
    return {
      status: "error",
      message: "We couldn't save your text. Please try again.",
    };

  const { error } = await supabase.rpc("register_source", {
    p_source_id: sourceId,
    p_space_id: spaceId,
    p_kind: format,
    p_title: title,
    p_storage_path: path,
    p_mime_type: FILE_KINDS[format].mime,
    p_size_bytes: bytes.byteLength,
  });
  if (error) {
    await supabase.storage.from(BUCKET).remove([path]);
    return { status: "error", message: quotaMessage(error.message) };
  }
  revalidatePath(`/spaces/${spaceId}`);
  return { status: "saved" };
}

const titleSchema = z.string().trim().min(1, "Give it a title.").max(300);

export async function renameSource(sourceId: string, title: string): Promise<ActionResult> {
  await requireUserId();
  const parsed = titleSchema.safeParse(title);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  if (!uuid.safeParse(sourceId).success) return { ok: false, message: "Source not found." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sources")
    .update({ title: parsed.data })
    .eq("id", sourceId)
    .select("space_id")
    .maybeSingle();
  if (error || !data) return { ok: false, message: "We couldn't rename this source." };
  revalidatePath(`/spaces/${data.space_id}`);
  return { ok: true };
}

/** FR-SRC-11: re-run ingestion (e.g. after a failure or a parser improvement). */
export async function reprocessSource(sourceId: string): Promise<ActionResult> {
  await requireUserId();
  if (!uuid.safeParse(sourceId).success) return { ok: false, message: "Source not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("reprocess_source", {
    p_source_id: sourceId,
  });
  if (error)
    return {
      ok: false,
      message: "This source is still being processed. Try again when it finishes.",
    };
  return { ok: true };
}

/**
 * FR-SRC-09: deleting a source removes the file and its passages. Concepts that cited it
 * stay (they may have learning history) but lose the citation.
 */
export async function deleteSource(sourceId: string): Promise<ActionResult> {
  await requireUserId();
  if (!uuid.safeParse(sourceId).success) return { ok: false, message: "Source not found." };
  const supabase = await createClient();
  const { data: source } = await supabase
    .from("sources")
    .select("id, space_id, storage_path")
    .eq("id", sourceId)
    .maybeSingle();
  if (!source) return { ok: false, message: "Source not found." };
  if (source.storage_path) {
    const { error } = await supabase.storage.from(BUCKET).remove([source.storage_path]);
    if (error)
      return {
        ok: false,
        message: "We couldn't delete the file. Please try again.",
      };
  }
  const { error } = await supabase.from("sources").delete().eq("id", sourceId);
  if (error)
    return {
      ok: false,
      message: "We couldn't delete this source. Please try again.",
    };
  revalidatePath(`/spaces/${source.space_id}`);
  return { ok: true };
}
