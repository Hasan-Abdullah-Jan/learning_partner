export * from "./blocks";
export * from "./chunk";
export * from "./detect";
export { parseMarkdown, parsePlainText } from "./markdown";
export { parseDocx, htmlToDocument } from "./docx";
export { parsePdf, type ParsedPdf } from "./pdf";

import type { ParsedDocument } from "./blocks";
import type { FileKind } from "./detect";
import { parseDocx } from "./docx";
import { parseMarkdown, parsePlainText } from "./markdown";
import { parsePdf } from "./pdf";

/** Parses a stored source file of a supported kind into the document model. */
export async function parseFile(kind: FileKind, bytes: Uint8Array): Promise<ParsedDocument & { lowTextPages?: number[] }> {
  switch (kind) {
    case "pdf":
      return parsePdf(bytes);
    case "docx":
      return parseDocx(bytes);
    case "markdown":
      return parseMarkdown(new TextDecoder().decode(bytes));
    case "text":
      return parsePlainText(new TextDecoder().decode(bytes));
  }
}
