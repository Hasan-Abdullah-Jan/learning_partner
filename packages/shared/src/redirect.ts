/**
 * Returns a safe, same-origin path to redirect to after sign-in, or the fallback.
 * Prevents open redirects through `?next=` (e.g. `//evil.com`, `https://evil.com`, `/\evil.com`).
 */
export function safeRedirectPath(next: unknown, fallback = "/today"): string {
  if (typeof next !== "string" || next.length === 0 || next.length > 512) return fallback;
  if (!next.startsWith("/")) return fallback;
  // Protocol-relative and backslash tricks that browsers treat as another origin.
  if (next.startsWith("//") || next.startsWith("/\\")) return fallback;
  // Control characters (including tab/newline that browsers strip) are never valid here.
  if (/[\u0000-\u001f\u007f]/.test(next)) return fallback;
  try {
    const base = "http://local.invalid";
    const url = new URL(next, base);
    if (url.origin !== base) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
