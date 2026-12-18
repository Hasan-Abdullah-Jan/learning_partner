import "server-only";
import { headers } from "next/headers";

/**
 * The public origin used in auth redirect links. Prefers NEXT_PUBLIC_SITE_URL so a spoofed
 * Host header cannot redirect sign-in emails elsewhere; Supabase also enforces its allow-list.
 */
export async function getSiteUrl(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  if (configured) return configured.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
