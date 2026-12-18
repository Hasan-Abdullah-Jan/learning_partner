import Link from "next/link";
import { Button } from "@/components/ui/button";

/** Shared header for signed-in pages. */
export function AppHeader() {
  return (
    <header className="mb-8 flex items-center justify-between gap-4">
      <nav aria-label="Main" className="flex items-center gap-1">
        <Link href="/today" className="mr-3 text-sm font-semibold text-primary">
          Learning Partner
        </Link>
        <Button asChild variant="ghost" size="sm">
          <Link href="/today">Today</Link>
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link href="/spaces">Spaces</Link>
        </Button>
      </nav>
      <form action="/auth/sign-out" method="post">
        <Button type="submit" variant="ghost" size="sm">
          Sign out
        </Button>
      </form>
    </header>
  );
}

export function PageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
      <AppHeader />
      {children}
    </div>
  );
}
