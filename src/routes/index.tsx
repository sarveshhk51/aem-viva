import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { Header } from "@/components/Header";
import { NeuralViz } from "@/components/NeuralViz";
import { Reveal } from "@/components/Reveal";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "VivaAI — AI-Powered Viva Testing Platform" },
      {
        name: "description",
        content:
          "Automate, secure, and personalize oral assessments with AI-generated questions, anti-cheating safeguards, and real-time evaluation.",
      },
      { property: "og:title", content: "VivaAI — AI-Powered Viva Testing" },
      {
        property: "og:description",
        content:
          "Automate, secure, and personalize oral assessments with AI-generated questions and anti-cheating safeguards.",
      },
    ],
  }),
  component: LandingPage,
});

function LandingPage() {
  return (
    <div className="min-h-screen bg-background">
      <Header />

      {/* HERO */}
      <section className="relative pt-32 pb-24 bg-hero overflow-hidden">
        <div className="absolute inset-0 grid-pattern pointer-events-none" />
        <div className="relative mx-auto max-w-7xl px-6">
          <div className="grid lg:grid-cols-2 gap-12 lg:gap-8 items-center">
            <div>
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.6 }}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-accent text-accent-foreground text-xs font-medium mb-6"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
                New · GPT-powered question generation
              </motion.div>

              <motion.h1
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.7, delay: 0.05 }}
                className="font-display text-5xl md:text-6xl lg:text-7xl font-semibold tracking-tight leading-[1.05]"
              >
                AI-Powered <br />
                <span className="text-gradient">Viva Testing</span> Platform
              </motion.h1>

              <motion.p
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.7, delay: 0.15 }}
                className="mt-6 text-lg text-muted-foreground max-w-xl leading-relaxed"
              >
                Automate, secure, and personalize oral assessments. Upload your
                material, and let AI craft tailored questions, monitor integrity,
                and evaluate in real time.
              </motion.p>

              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.7, delay: 0.25 }}
                className="mt-8 flex flex-wrap items-center gap-3"
              >
                <Link
                  to="/login/student"
                  className="group inline-flex items-center gap-2 text-sm font-medium px-5 py-3 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 transition-opacity shadow-soft"
                >
                  Login as Student
                  <span className="transition-transform group-hover:translate-x-0.5">
                    →
                  </span>
                </Link>
                <Link
                  to="/login/faculty"
                  className="inline-flex items-center gap-2 text-sm font-medium px-5 py-3 rounded-xl bg-background border border-border hover:border-foreground/30 transition-colors"
                >
                  Login as Faculty
                </Link>
              </motion.div>

              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.5 }}
                className="mt-10 flex items-center gap-6 text-xs text-muted-foreground"
              >
                <Stat label="Questions generated" value="1.2M+" />
                <span className="h-8 w-px bg-border" />
                <Stat label="Institutions" value="48" />
                <span className="h-8 w-px bg-border" />
                <Stat label="Integrity rate" value="99.4%" />
              </motion.div>
            </div>

            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.8, delay: 0.2 }}
            >
              <NeuralViz />
            </motion.div>
          </div>
        </div>
      </section>

      {/* FEATURES */}
      <section id="features" className="py-24 md:py-32 bg-background">
        <div className="mx-auto max-w-7xl px-6">
          <Reveal>
            <div className="max-w-2xl">
              <p className="text-sm font-medium text-primary mb-3">Features</p>
              <h2 className="font-display text-4xl md:text-5xl font-semibold tracking-tight">
                Everything you need to run{" "}
                <span className="text-gradient">smarter vivas</span>.
              </h2>
              <p className="mt-4 text-lg text-muted-foreground">
                Built end-to-end for faculty and students. Premium tooling, zero
                friction.
              </p>
            </div>
          </Reveal>

          <div className="mt-16 grid md:grid-cols-3 gap-5">
            {features.map((f, i) => (
              <Reveal key={f.title} delay={i * 0.08}>
                <FeatureCard {...f} />
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section id="how" className="py-24 md:py-32 bg-surface">
        <div className="mx-auto max-w-7xl px-6">
          <Reveal>
            <div className="max-w-2xl">
              <p className="text-sm font-medium text-primary mb-3">How it works</p>
              <h2 className="font-display text-4xl md:text-5xl font-semibold tracking-tight">
                From PDF to graded test in minutes.
              </h2>
            </div>
          </Reveal>

          <div className="mt-16 grid md:grid-cols-4 gap-4">
            {steps.map((s, i) => (
              <Reveal key={s.title} delay={i * 0.08}>
                <div className="relative h-full rounded-3xl bg-background border border-border p-6 shadow-soft">
                  <div className="text-xs font-mono text-muted-foreground mb-4">
                    0{i + 1}
                  </div>
                  <h3 className="font-display font-semibold text-lg mb-2">
                    {s.title}
                  </h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    {s.desc}
                  </p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* SECURITY */}
      <section id="security" className="py-24 md:py-32 bg-background">
        <div className="mx-auto max-w-7xl px-6">
          <div className="grid lg:grid-cols-2 gap-12 items-center">
            <Reveal>
              <p className="text-sm font-medium text-primary mb-3">
                Anti-cheating
              </p>
              <h2 className="font-display text-4xl md:text-5xl font-semibold tracking-tight">
                Integrity, by design.
              </h2>
              <p className="mt-4 text-lg text-muted-foreground">
                Full-screen enforcement, tab-switch detection, and instant lockouts
                with faculty resume approval — all running quietly in the
                background.
              </p>
              <ul className="mt-8 space-y-3">
                {[
                  "Forced full-screen mode on test start",
                  "Detects tab switching, blur, and exit",
                  "Auto-pause and lockout on violation",
                  "Faculty-only resume approval",
                ].map((item) => (
                  <li
                    key={item}
                    className="flex items-start gap-3 text-sm text-foreground"
                  >
                    <span className="mt-0.5 h-5 w-5 rounded-full bg-success/15 text-success flex items-center justify-center flex-shrink-0">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
                        <path
                          d="M5 12l5 5L20 7"
                          stroke="currentColor"
                          strokeWidth="3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
            </Reveal>

            <Reveal delay={0.1}>
              <div className="relative">
                <div className="absolute -inset-4 bg-mesh rounded-[2rem] opacity-60 blur-2xl" />
                <div className="relative rounded-3xl bg-background border border-border shadow-elevated overflow-hidden">
                  <div className="px-5 py-3 border-b border-border flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-destructive/60" />
                    <span className="h-2.5 w-2.5 rounded-full bg-warning/60" />
                    <span className="h-2.5 w-2.5 rounded-full bg-success/60" />
                    <span className="ml-3 text-xs text-muted-foreground font-mono">
                      live monitor
                    </span>
                  </div>
                  <div className="p-5 space-y-3">
                    {[
                      { name: "Aarav S.", status: "active", color: "success" },
                      { name: "Priya M.", status: "tab switch · paused", color: "destructive" },
                      { name: "Rohan K.", status: "active", color: "success" },
                      { name: "Ishita R.", status: "fullscreen exit", color: "warning" },
                      { name: "Kabir T.", status: "submitted · 92%", color: "primary" },
                    ].map((s, i) => (
                      <motion.div
                        key={s.name}
                        initial={{ opacity: 0, x: -8 }}
                        whileInView={{ opacity: 1, x: 0 }}
                        viewport={{ once: true }}
                        transition={{ delay: i * 0.08 }}
                        className="flex items-center justify-between p-3 rounded-xl bg-surface"
                      >
                        <div className="flex items-center gap-3">
                          <div className="h-8 w-8 rounded-full bg-accent text-accent-foreground text-xs font-semibold flex items-center justify-center">
                            {s.name.charAt(0)}
                          </div>
                          <span className="text-sm font-medium">{s.name}</span>
                        </div>
                        <span
                          className={`text-xs font-medium ${
                            s.color === "success"
                              ? "text-success"
                              : s.color === "destructive"
                                ? "text-destructive"
                                : s.color === "warning"
                                  ? "text-warning"
                                  : "text-primary"
                          }`}
                        >
                          {s.status}
                        </span>
                      </motion.div>
                    ))}
                  </div>
                </div>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-24 md:py-32">
        <div className="mx-auto max-w-5xl px-6">
          <Reveal>
            <div className="relative overflow-hidden rounded-[2rem] bg-foreground text-background p-12 md:p-16 text-center">
              <div
                className="absolute inset-0 opacity-30"
                style={{ background: "var(--gradient-mesh)" }}
              />
              <div className="relative">
                <h2 className="font-display text-4xl md:text-5xl font-semibold tracking-tight">
                  Ready to redefine your viva?
                </h2>
                <p className="mt-4 text-base md:text-lg text-background/70 max-w-xl mx-auto">
                  Join faculty and students already running smarter, fairer
                  assessments.
                </p>
                <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                  <Link
                    to="/login/faculty"
                    className="inline-flex items-center gap-2 text-sm font-medium px-5 py-3 rounded-xl bg-background text-foreground hover:opacity-90 transition-opacity"
                  >
                    Get started as Faculty →
                  </Link>
                  <Link
                    to="/login/student"
                    className="inline-flex items-center gap-2 text-sm font-medium px-5 py-3 rounded-xl bg-background/10 text-background hover:bg-background/20 transition-colors"
                  >
                    Join as Student
                  </Link>
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      <footer className="border-t border-border py-10">
        <div className="mx-auto max-w-7xl px-6 flex flex-col md:flex-row items-center justify-between gap-4 text-sm text-muted-foreground">
          <p>© {new Date().getFullYear()} VivaAI. Built for VIT.</p>
          <div className="flex items-center gap-6">
            <a href="#" className="hover:text-foreground transition-colors">
              Privacy
            </a>
            <a href="#" className="hover:text-foreground transition-colors">
              Terms
            </a>
            <a href="#" className="hover:text-foreground transition-colors">
              Contact
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="font-display text-xl font-semibold text-foreground">
        {value}
      </div>
      <div className="mt-0.5">{label}</div>
    </div>
  );
}

interface Feature {
  title: string;
  desc: string;
  icon: React.ReactNode;
}

const features: Feature[] = [
  {
    title: "AI Question Generation",
    desc: "Upload PDFs or PPTs. Get up to 50 categorized questions with model answers in seconds.",
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
        <path
          d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    title: "Anti-Cheating System",
    desc: "Full-screen enforcement, tab detection, and faculty-controlled lockouts keep tests honest.",
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
        <path
          d="M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6l8-4z"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M9 12l2 2 4-4"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    title: "Real-time Evaluation",
    desc: "MCQs auto-graded the moment students submit. Live leaderboards and per-student analytics.",
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
        <path
          d="M3 3v18h18M7 14l4-4 4 4 6-6"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
];

function FeatureCard({ title, desc, icon }: Feature) {
  return (
    <div className="group h-full rounded-3xl bg-background border border-border p-7 shadow-soft hover:shadow-elevated transition-all hover:-translate-y-0.5">
      <div className="h-11 w-11 rounded-2xl bg-accent text-accent-foreground flex items-center justify-center mb-5 group-hover:scale-105 transition-transform">
        {icon}
      </div>
      <h3 className="font-display font-semibold text-lg mb-2">{title}</h3>
      <p className="text-sm text-muted-foreground leading-relaxed">{desc}</p>
    </div>
  );
}

const steps = [
  { title: "Upload material", desc: "Drop a PDF or PPT and pick difficulty + topics." },
  { title: "AI generates", desc: "Up to 50 questions with model answers, sorted by topic." },
  { title: "Curate & publish", desc: "Edit, select, then publish to your classroom code." },
  { title: "Monitor & grade", desc: "Live monitoring, auto-grading, and leaderboards." },
];
