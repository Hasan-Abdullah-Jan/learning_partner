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

/**
 * Checks the file's bytes match its claimed kind (content-type validation, PRD §20.3).
 * Returns false for, e.g., an executable renamed to .pdf.
 */
export function contentMatchesKind(bytes: Uint8Array, kind: FileKind): boolean {
  const head = (n: number) => String.fromCharCode(...bytes.subarray(0, n));
  switch (kind) {
    case "pdf":
      return head(5) === "%PDF-";
    case "docx": {
      if (head(4) !== "PK\u0003\u0004") return false;
      // A DOCX zip names word/document.xml in its central directory.
      const tail = Buffer.from(bytes.subarray(Math.max(0, bytes.length - 65536))).toString("latin1");
      const start = Buffer.from(bytes.subarray(0, 65536)).toString("latin1");
      return tail.includes("word/document.xml") || start.includes("word/document.xml");
    }
    case "markdown":
    case "text":
      return isLikelyText(bytes);
  }
}

function isLikelyText(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, 8192);
  if (sample.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(sample.length < bytes.length ? trimPartialUtf8(sample) : sample);
    return true;
  } catch {
    return false;
  }
}

/** Drops an incomplete UTF-8 sequence cut off at the end of a sample. */
function trimPartialUtf8(sample: Uint8Array): Uint8Array {
  let end = sample.length;
  for (let i = 1; i <= 3 && end - i >= 0; i++) {
    const b = sample[end - i]!;
    if ((b & 0xc0) === 0x80) continue;
    if (b >= 0xc0) end -= i;
    break;
  }
  return sample.subarray(0, end);
}
