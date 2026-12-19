/**
 * Parses the longest valid reading of an incomplete JSON document, keeping strings that are
 * still being written (so streamed text shows as it arrives). Returns undefined when nothing
 * parseable has arrived yet.
 */
export function parsePartialJson(input: string): unknown {
  let cut = input.length;
  for (let attempts = 0; cut > 0 && attempts < 64; attempts++) {
    const candidate = complete(input.slice(0, cut));
    if (candidate !== null) {
      try {
        return JSON.parse(candidate);
      } catch {
        // fall through and back off
      }
    }
    cut = previousBoundary(input, cut);
  }
  return undefined;
}

/** Closes an open string and open containers; null when the tail cannot be completed. */
function complete(text: string): string | null {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") stack.push(ch);
    else if (ch === "}" || ch === "]") stack.pop();
  }
  let out = text;
  if (inString) {
    // Drop a dangling escape or a \u escape that has not finished.
    out = out.replace(/\\u[0-9a-fA-F]{0,3}$/, "");
    if (escaped) out = out.slice(0, -1);
    out += '"';
  }
  out = out.trimEnd();
  if (out.endsWith(",")) out = out.slice(0, -1);
  if (out.endsWith(":")) return null;
  for (let i = stack.length - 1; i >= 0; i--) out += stack[i] === "{" ? "}" : "]";
  return out;
}

/** The position just after the last structural character before `cut`. */
function previousBoundary(input: string, cut: number): number {
  for (let i = cut - 1; i > 0; i--) {
    const ch = input[i - 1];
    if (ch === "," || ch === "{" || ch === "[") return i - 1 === cut - 1 ? i - 1 : i;
  }
  return 0;
}
