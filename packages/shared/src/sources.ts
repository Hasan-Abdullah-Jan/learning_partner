/** Upload limits shown to the learner; the database enforces the same (FR-SRC-01, FR-SRC-12). */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_PASTE_CHARS = 200_000;

export const UPLOAD_ACCEPT = ".pdf,.docx,.md,.markdown,.txt";

export type SourceStatus = "pending" | "processing" | "ready" | "failed";

/** Messages for quota errors raised by register_source. */
export const QUOTA_MESSAGES: Record<string, string> = {
  "quota:file_too_large": "This file is larger than 50 MB.",
  "quota:too_many_sources": "You've reached 50 sources. Remove some you no longer need to add more.",
  "quota:storage_full": "Your 500 MB of storage is full. Remove some sources to add more.",
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A storage-safe file name: keeps the extension, drops path parts and odd characters. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  const cleaned = base
    .normalize("NFKD")
    .replace(/[^\w.\- ]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/^[.-]+/, "")
    .slice(-120);
  return cleaned || "file";
}

/** Title for a source from its file name: no extension, separators as spaces. */
export function titleFromFileName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? name).replace(/\.[A-Za-z0-9]{1,8}$/, "");
  return base.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 300) || "Untitled";
}

/** Source kinds that can be uploaded as files in the MVP (FR-SRC-01). */
export type FileKind = "pdf" | "docx" | "markdown" | "text";

export const FILE_KINDS: Record<FileKind, { mime: string; extensions: string[]; label: string }> = {
  pdf: { mime: "application/pdf", extensions: [".pdf"], label: "PDF" },
  docx: {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extensions: [".docx"],
    label: "Word document",
  },
  markdown: { mime: "text/markdown", extensions: [".md", ".markdown"], label: "Markdown" },
  text: { mime: "text/plain", extensions: [".txt"], label: "Text" },
};

/** Maps a file name to a kind by extension, or null if the type is not supported. */
export function kindFromFileName(name: string): FileKind | null {
  const lower = name.toLowerCase();
  for (const [kind, info] of Object.entries(FILE_KINDS) as [FileKind, (typeof FILE_KINDS)[FileKind]][]) {
    if (info.extensions.some((ext) => lower.endsWith(ext))) return kind;
  }
  return null;
}
