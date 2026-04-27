import { createFileRoute, Link } from "@tanstack/react-router";
import { Logo } from "@/components/Logo";
import { BrandLogo } from "@/components/BrandLogo";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "VivaAI — AI-Powered Viva Examination" },
      {
        name: "description",
        content:
          "Voice-driven oral exams, AI evaluation, live proctoring. Secure login for students and faculty.",
      },
    ],
  }),
  component: LandingPage,
});

function LandingPage() {
  return (
    <div className="min-h-screen bg-background flex flex-col relative overflow-hidden">
      {/* Subtle ambient gradient — single static layer, no JS animations */}
      <div
        className="absolute inset-x-0 top-0 h-[480px] pointer-events-none opacity-70"
        style={{ background: "var(--gradient-mesh)" }}
        aria-hidden
      />

      <header className="relative px-6 py-5">
        <Logo />
      </header>

      <main className="relative flex-1 flex items-center justify-center px-6">
        <div className="w-full max-w-md text-center">
          <div className="flex justify-center mb-8">
            <BrandLogo size="xl" />
          </div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-background/80 backdrop-blur border border-border text-[11px] font-medium text-muted-foreground mb-6">
            <span className="h-1.5 w-1.5 rounded-full bg-success" />
            Live · AI-proctored vivas
          </div>
          <h1 className="font-display text-4xl md:text-5xl font-semibold tracking-tight">
            AI Viva Platform
          </h1>
          <p className="mt-3 text-base text-muted-foreground">
            Voice-driven oral exams. Real-time AI evaluation. Hands-free proctoring.
          </p>

          <div className="mt-10 grid gap-3">
            <Link
              to="/login/student"
              preload="intent"
              className="inline-flex items-center justify-center text-sm font-medium px-5 py-3.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 transition-opacity shadow-soft"
            >
              Login as Student
            </Link>
            <Link
              to="/login/faculty"
              preload="intent"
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

      <footer className="relative py-6 text-center text-xs text-muted-foreground">
        © {new Date().getFullYear()} VivaAI · Built for VIT
      </footer>
    </div>
  );
}
