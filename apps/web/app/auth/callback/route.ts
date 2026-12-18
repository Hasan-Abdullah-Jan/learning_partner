import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { safeRedirectPath } from "@lp/shared";
import { createClient } from "@/lib/supabase/server";

const OTP_TYPES: readonly EmailOtpType[] = ["magiclink", "signup", "email", "invite", "recovery", "email_change"];

/**
 * Completes sign-in for both flows:
 * - `?code=` (PKCE: Google OAuth, and magic links opened in the same browser)
 * - `?token_hash=&type=` (magic links via the recommended email template; works across devices)
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const next = safeRedirectPath(searchParams.get("next"));
  const supabase = await createClient();

  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  let userId: string | undefined;
  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) userId = data.user?.id;
  } else if (tokenHash && type && OTP_TYPES.includes(type)) {
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (!error) userId = data.user?.id;
  }

  if (!userId) return NextResponse.redirect(new URL("/sign-in?error=link", origin));

  // New learners go straight to onboarding rather than bouncing through `next`.
  const { data: profile } = await supabase.from("profiles").select("onboarded_at").eq("user_id", userId).single();
  return NextResponse.redirect(new URL(profile?.onboarded_at ? next : "/onboarding", origin));
}
