import { Card, CardDescription, CardTitle } from "@/components/ui/card";

/** Shown in place of auth UI when Supabase environment variables are missing (local dev without a project). */
export function SetupNotice() {
  return (
    <Card role="alert" className="border-amber-500/50">
      <CardTitle>Supabase is not configured yet</CardTitle>
      <CardDescription className="mt-2">
        Set <code>NEXT_PUBLIC_SUPABASE_URL</code> and <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> in{" "}
        <code>apps/web/.env.local</code>, then restart the dev server. See <code>docs/SETUP.md</code>.
      </CardDescription>
    </Card>
  );
}
