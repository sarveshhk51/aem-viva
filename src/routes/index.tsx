import { createFileRoute, Link } from "@tanstack/react-router";
import { Logo } from "@/components/Logo";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "VivaAI — AI-Powered Viva Examination" },
      {
        name: "description",
        content:
          "Login as student or faculty to access the AI viva examination platform.",
      },
    ],
  }),
  component: LandingPage,
});

function LandingPage() {
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="px-6 py-5">
        <Logo />
      </header>

      <main className="flex-1 flex items-center justify-center px-6">
        <div className="w-full max-w-md text-center">
          <h1 className="font-display text-4xl md:text-5xl font-semibold tracking-tight">
            AI Viva Platform
          </h1>
          <p className="mt-3 text-base text-muted-foreground">
            Voice-driven viva, AI evaluation, live proctoring.
          </p>

          <div className="mt-10 grid gap-3">
            <Link
              to="/login/student"
              className="inline-flex items-center justify-center text-sm font-medium px-5 py-3.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 transition-opacity shadow-soft"
            >
              Login as Student
            </Link>
            <Link
              to="/login/faculty"
              className="inline-flex items-center justify-center text-sm font-medium px-5 py-3.5 rounded-xl bg-background border border-border hover:border-foreground/30 transition-colors"
            >
              Login as Faculty
            </Link>
          </div>

          <p className="mt-8 text-xs text-muted-foreground">
            Restricted to <span className="font-mono">@vit.edu</span> accounts
          </p>
        </div>
      </main>

      <footer className="py-6 text-center text-xs text-muted-foreground">
        © {new Date().getFullYear()} VivaAI · Built for VIT
      </footer>
    </div>
  );
}
