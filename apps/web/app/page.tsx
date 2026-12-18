import Link from "next/link";
import { Button } from "@/components/ui/button";

const PILLARS = [
  {
    title: "Teaches, not just answers",
    body: "Your companion checks what you understood, fixes misconceptions, and helps you apply ideas yourself.",
  },
  {
    title: "Grounded in your material",
    body: "Answers cite your own notes and papers, and say clearly when something is inference or uncertain.",
  },
  {
    title: "Proves your progress",
    body: "Every concept shows what you can actually do, backed by evidence, including what is starting to fade.",
  },
];

export default function Landing() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-12 px-6 py-16">
      <div className="space-y-5">
        <p className="text-sm font-medium text-primary">Learning Partner</p>
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
          One companion that knows how you learn.
        </h1>
        <p className="max-w-xl text-lg text-muted-foreground">
          Bring a goal, a document or a question. Learn it deeply, remember it, and see what you can really do.
        </p>
        <div className="flex gap-3">
          <Button asChild size="lg">
            <Link href="/sign-in">Get started</Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="/sign-in">Sign in</Link>
          </Button>
        </div>
      </div>
      <ul className="grid gap-6 sm:grid-cols-3">
        {PILLARS.map((p) => (
          <li key={p.title} className="space-y-1.5">
            <h2 className="font-medium">{p.title}</h2>
            <p className="text-sm text-muted-foreground">{p.body}</p>
          </li>
        ))}
      </ul>
    </main>
  );
}
