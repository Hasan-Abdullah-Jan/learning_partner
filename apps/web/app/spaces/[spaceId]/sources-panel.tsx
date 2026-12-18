"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import { FILE_KINDS, UPLOAD_ACCEPT, formatBytes, type FileKind } from "@lp/shared";
import { FieldError } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import type { Database } from "@/lib/database.types";
import {
  addPastedText,
  deleteSource,
  finalizeUpload,
  prepareUpload,
  renameSource,
  reprocessSource,
  type PasteState,
} from "./sources/actions";

type SourceRow = Database["public"]["Tables"]["sources"]["Row"];
export type SourceSummary = Pick<
  SourceRow,
  | "id"
  | "title"
  | "kind"
  | "status"
  | "stage"
  | "error"
  | "size_bytes"
  | "page_count"
  | "chunk_count"
  | "concepts_status"
  | "created_at"
>;

interface UploadItem {
  key: string;
  name: string;
  size: number;
  phase: "checking" | "uploading" | "saving" | "error";
  progress: number;
  message?: string;
}

/** PUTs the file to the signed URL with XHR so the learner sees real progress. */
function putWithProgress(url: string, file: File, contentType: string, onProgress: (fraction: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("apikey", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "");
    xhr.setRequestHeader("content-type", contentType);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(String(xhr.status))));
    xhr.onerror = () => reject(new Error("network"));
    xhr.send(file);
  });
}

/**
 * FR-SRC-01/02/06: add files or pasted text, and watch each source move through
 * processing live (Supabase Realtime on the learner's own rows; RLS applies).
 */
export function SourcesPanel({ spaceId, initialSources }: { spaceId: string; initialSources: SourceSummary[] }) {
  const router = useRouter();
  const [sources, setSources] = useState(initialSources);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [announcement, setAnnouncement] = useState("");

  const sourcesRef = useRef(sources);
  useEffect(() => {
    sourcesRef.current = sources;
  }, [sources]);
  // The server list is the source of truth after navigation or revalidation.
  const [serverSources, setServerSources] = useState(initialSources);
  if (initialSources !== serverSources) {
    setServerSources(initialSources);
    setSources(initialSources);
  }

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    void (async () => {
      // Join with the learner's token, or RLS hides every change from this channel.
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      if (data.session) await supabase.realtime.setAuth(data.session.access_token);
      if (cancelled) return;
      channel = supabase
        .channel(`sources:${spaceId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "sources",
            filter: `space_id=eq.${spaceId}`,
          },
          (payload) => {
            if (payload.eventType === "DELETE") {
              const id = (payload.old as Partial<SourceRow>).id;
              setSources((list) => list.filter((s) => s.id !== id));
              return;
            }
            const row = payload.new as SourceRow;
            const previous = sourcesRef.current.find((s) => s.id === row.id);
            if (previous && previous.status !== row.status) {
              if (row.status === "ready") setAnnouncement(`${row.title} is ready.`);
              if (row.status === "failed") setAnnouncement(`${row.title} couldn't be processed.`);
            }
            // New concepts to review: reload the server-rendered concept list.
            if (previous && previous.concepts_status !== "ready" && row.concepts_status === "ready") router.refresh();
            setSources((list) =>
              list.some((s) => s.id === row.id)
                ? list.map((s) => (s.id === row.id ? { ...s, ...row } : s))
                : [row, ...list],
            );
          },
        )
        // Changes made before the subscription was live are not replayed: resync once it is.
        .subscribe((status) => {
          if (status === "SUBSCRIBED") router.refresh();
        });
    })();
    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [spaceId, router]);

  // Safety net if Realtime is unavailable: re-read slowly while anything is still processing.
  const processing = sources.some(
    (s) =>
      s.status === "pending" ||
      s.status === "processing" ||
      (s.status === "ready" && (s.concepts_status === "pending" || s.concepts_status === "processing")),
  );
  useEffect(() => {
    if (!processing) return;
    const timer = window.setInterval(() => router.refresh(), 15_000);
    return () => window.clearInterval(timer);
  }, [processing, router]);

  const update = (key: string, patch: Partial<UploadItem>) =>
    setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...patch } : u)));

  async function uploadOne(file: File) {
    const key = `${file.name}-${file.size}-${crypto.randomUUID()}`;
    setUploads((list) => [...list, { key, name: file.name, size: file.size, phase: "checking", progress: 0 }]);
    try {
      const prepared = await prepareUpload(spaceId, {
        name: file.name,
        size: file.size,
      });
      if (!prepared.ok) return update(key, { phase: "error", message: prepared.message });
      const { upload } = prepared;
      update(key, { phase: "uploading" });
      await putWithProgress(upload.signedUrl, file, upload.contentType, (progress) => update(key, { progress }));
      update(key, { phase: "saving", progress: 1 });
      const done = await finalizeUpload(spaceId, {
        sourceId: upload.sourceId,
        path: upload.path,
        fileName: file.name,
      });
      if (!done.ok) return update(key, { phase: "error", message: done.message });
      setUploads((list) => list.filter((u) => u.key !== key));
      router.refresh();
    } catch {
      update(key, {
        phase: "error",
        message: "The upload failed. Check your connection and try again.",
      });
    }
  }

  function addFiles(files: FileList | null) {
    if (!files) return;
    for (const file of Array.from(files)) void uploadOne(file);
    if (inputRef.current) inputRef.current.value = "";
  }

  return (
    <div className="space-y-4">
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          addFiles(e.dataTransfer.files);
        }}
        className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
          dragging ? "border-primary bg-primary/5" : "border-border"
        }`}
      >
        <p className="text-sm text-muted-foreground">
          Drop PDF, Word, Markdown or text files here (up to 50 MB each), or
        </p>
        <Button type="button" variant="outline" className="mt-3" onClick={() => inputRef.current?.click()}>
          Choose files
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={UPLOAD_ACCEPT}
          className="sr-only"
          aria-label="Choose files to add"
          onChange={(e) => addFiles(e.target.files)}
        />
      </div>

      <PasteForm spaceId={spaceId} />

      {uploads.length > 0 && (
        <ul aria-label="Uploads in progress" className="space-y-2">
          {uploads.map((u) => (
            <li key={u.key} className="rounded-lg border border-border p-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="truncate font-medium">{u.name}</span>
                {u.phase === "error" ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setUploads((list) => list.filter((x) => x.key !== u.key))}
                  >
                    Dismiss
                  </Button>
                ) : (
                  <span className="shrink-0 text-muted-foreground">
                    {u.phase === "checking"
                      ? "Checking…"
                      : u.phase === "saving"
                        ? "Saving…"
                        : `${Math.round(u.progress * 100)}%`}
                  </span>
                )}
              </div>
              {u.phase === "error" ? (
                <p role="alert" className="mt-1 text-destructive">
                  {u.message}
                </p>
              ) : (
                <div
                  role="progressbar"
                  aria-label={`Uploading ${u.name}`}
                  aria-valuenow={Math.round(u.progress * 100)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className="h-full bg-primary transition-[width]"
                    style={{ width: `${Math.max(4, u.progress * 100)}%` }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {sources.length === 0 && uploads.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No sources yet. Add the notes, papers or chapters you&apos;re learning from, and answers in this Space will
          cite them.
        </p>
      ) : (
        <ul aria-label="Sources" className="divide-y divide-border rounded-xl border border-border">
          {sources.map((source) => (
            <SourceItem key={source.id} spaceId={spaceId} source={source} />
          ))}
        </ul>
      )}
    </div>
  );
}

function PasteForm({ spaceId }: { spaceId: string }) {
  const [state, action, pending] = useActionState<PasteState, FormData>(addPastedText.bind(null, spaceId), {
    status: "idle",
  });
  const formRef = useRef<HTMLFormElement>(null);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const id = useId();
  useEffect(() => {
    if (state.status === "saved") {
      formRef.current?.reset();
      if (detailsRef.current) detailsRef.current.open = false;
    }
  }, [state]);
  return (
    <details ref={detailsRef} className="rounded-xl border border-border px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium">Paste text instead</summary>
      <form ref={formRef} action={action} className="mt-4 space-y-3">
        <div className="space-y-2">
          <Label htmlFor={`${id}-title`}>Title</Label>
          <Input id={`${id}-title`} name="title" maxLength={300} aria-describedby={`${id}-title-error`} />
          <FieldError id={`${id}-title-error`} message={state.fieldErrors?.title} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-text`}>Text</Label>
          <Textarea id={`${id}-text`} name="text" rows={8} aria-describedby={`${id}-text-error`} />
          <FieldError id={`${id}-text-error`} message={state.fieldErrors?.text} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="format" value="markdown" className="size-4 accent-primary" />
          It&apos;s Markdown (keep headings and lists)
        </label>
        <FieldError id={`${id}-error`} message={state.message} />
        <Button type="submit" disabled={pending}>
          {pending ? "Adding…" : "Add text"}
        </Button>
      </form>
    </details>
  );
}

const STATUS_LABEL: Record<string, string> = {
  pending: "Waiting to process",
  processing: "Processing",
  ready: "Ready",
  failed: "Couldn't process",
};

function SourceItem({ spaceId, source }: { spaceId: string; source: SourceSummary }) {
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const kindLabel = FILE_KINDS[source.kind as FileKind]?.label ?? source.kind;
  const busy = source.status === "pending" || source.status === "processing";

  const run = (fn: () => Promise<{ ok: boolean; message?: string }>) =>
    start(async () => {
      const result = await fn();
      setMessage(result.ok ? null : (result.message ?? "That didn't work."));
      if (result.ok) router.refresh();
    });

  const details = [
    kindLabel,
    formatBytes(source.size_bytes),
    source.page_count ? `${source.page_count} pages` : null,
    source.status === "ready" ? `${source.chunk_count} ${source.chunk_count === 1 ? "passage" : "passages"}` : null,
  ].filter(Boolean);

  return (
    <li className="space-y-2 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          {editing ? (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const title = String(new FormData(e.currentTarget).get("title") ?? "");
                run(async () => {
                  const r = await renameSource(source.id, title);
                  if (r.ok) setEditing(false);
                  return r;
                });
              }}
            >
              <Input name="title" defaultValue={source.title} aria-label="Source title" autoFocus maxLength={300} />
              <Button type="submit" size="sm" disabled={pending}>
                Save
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </form>
          ) : source.status === "ready" ? (
            <Link href={`/spaces/${spaceId}/sources/${source.id}`} className="font-medium hover:underline">
              {source.title}
            </Link>
          ) : (
            <p className="font-medium">{source.title}</p>
          )}
          <p className="text-sm text-muted-foreground">{details.join(" · ")}</p>
        </div>
        <StatusBadge status={source.status} />
      </div>

      {busy && (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {source.stage ?? STATUS_LABEL[source.status]}
        </p>
      )}
      {source.status === "failed" && source.error && <p className="text-sm text-destructive">{source.error}</p>}
      {source.status === "ready" && source.concepts_status === "processing" && (
        <p className="text-sm text-muted-foreground">Finding key concepts…</p>
      )}
      {source.status === "ready" && source.concepts_status === "skipped" && (
        <p className="text-sm text-muted-foreground">
          Concept suggestions are unavailable right now; you can still add concepts yourself.
        </p>
      )}
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}

      {!editing && (
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)} disabled={pending}>
            Rename
          </Button>
          {!busy && (
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => reprocessSource(source.id))}>
              {source.status === "failed" ? "Try again" : "Re-process"}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            disabled={pending}
            onClick={() => {
              if (
                window.confirm(`Delete “${source.title}”? Its passages are removed and answers will no longer cite it.`)
              ) {
                run(() => deleteSource(source.id));
              }
            }}
          >
            Delete
          </Button>
        </div>
      )}
    </li>
  );
}

function StatusBadge({ status }: { status: string }) {
  const tone =
    status === "ready"
      ? "border-primary/30 text-primary"
      : status === "failed"
        ? "border-destructive/40 text-destructive"
        : "border-border text-muted-foreground";
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${tone}`}
    >
      {(status === "pending" || status === "processing") && (
        <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-current" />
      )}
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}
