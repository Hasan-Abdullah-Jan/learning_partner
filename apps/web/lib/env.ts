/**
 * Public Supabase configuration. Both values are safe to expose to the browser:
 * data protection comes from row-level security, not from hiding the key.
 * Returns null when unset so the app can show a setup notice instead of crashing.
 */
export function getSupabaseEnv(): { url: string; publishableKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) return null;
  return { url, publishableKey };
}

/**
 * Google sign-in is offered only once the provider is enabled in Supabase (docs/SETUP.md).
 * Supabase answers a disabled provider with a bare JSON error, so the button must not show.
 */
export function isGoogleAuthEnabled(): boolean {
  return process.env.AUTH_GOOGLE_ENABLED === "true";
}

export function requireSupabaseEnv() {
  const env = getSupabaseEnv();
  if (!env) {
    throw new Error(
      "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (see docs/SETUP.md).",
    );
  }
  return env;
}
