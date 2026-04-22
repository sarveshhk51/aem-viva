import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { useState } from "react";

export const Route = createFileRoute("/faculty/")({
  component: FacultyOverview,
});

function FacultyOverview() {
  const [code] = useState("VIT-7K2A");
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Welcome back</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
            Dr. Mehta's Classroom
          </h1>
        </div>
        <Link
          to="/faculty/generate"
          className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 transition-opacity"
        >
          <span>+</span> New question set
        </Link>
      </header>

      {/* Stat cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "Students joined", value: "42", change: "+6 today" },
          { label: "Active tests", value: "1", change: "Live" },
          { label: "Avg score", value: "78%", change: "+4% vs last" },
          { label: "Violations", value: "2", change: "Last 24h" },
        ].map((s, i) => (
          <motion.div
            key={s.label}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            className="rounded-2xl bg-background border border-border p-5 shadow-soft"
          >
            <div className="text-xs text-muted-foreground">{s.label}</div>
            <div className="mt-2 font-display text-3xl font-semibold tracking-tight">
              {s.value}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">{s.change}</div>
          </motion.div>
        ))}
      </div>

      {/* Classroom code */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2 }}
        className="rounded-3xl bg-foreground text-background p-8 md:p-10 relative overflow-hidden"
      >
        <div
          className="absolute inset-0 opacity-30"
          style={{ background: "var(--gradient-mesh)" }}
        />
        <div className="relative grid md:grid-cols-2 gap-6 items-center">
          <div>
            <p className="text-sm text-background/60 mb-2">Classroom code</p>
            <div className="font-display text-5xl md:text-6xl font-semibold tracking-tight">
              {code}
            </div>
            <p className="mt-3 text-sm text-background/70 max-w-md">
              Share this code with your students. They join instantly from the
              student portal.
            </p>
          </div>
          <div className="flex md:justify-end">
            <button
              onClick={copy}
              className="inline-flex items-center gap-2 text-sm font-medium px-5 py-3 rounded-xl bg-background text-foreground hover:opacity-90 transition-opacity"
            >
              {copied ? "Copied ✓" : "Copy code"}
            </button>
          </div>
        </div>
      </motion.div>

      {/* Recent students */}
      <div className="rounded-3xl bg-background border border-border overflow-hidden">
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <h2 className="font-display font-semibold">Joined students</h2>
          <span className="text-xs text-muted-foreground">Live</span>
        </div>
        <div className="divide-y divide-border">
          {[
            { name: "Aarav Sharma", email: "aarav@vit.edu", joined: "2m ago" },
            { name: "Priya Mehra", email: "priya@vit.edu", joined: "5m ago" },
            { name: "Rohan Kapoor", email: "rohan@vit.edu", joined: "11m ago" },
            { name: "Ishita Rao", email: "ishita@vit.edu", joined: "22m ago" },
            { name: "Kabir Tandon", email: "kabir@vit.edu", joined: "1h ago" },
          ].map((s) => (
            <div
              key={s.email}
              className="px-6 py-4 flex items-center justify-between hover:bg-secondary/50 transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-full bg-accent text-accent-foreground text-sm font-semibold flex items-center justify-center">
                  {s.name.charAt(0)}
                </div>
                <div>
                  <div className="text-sm font-medium">{s.name}</div>
                  <div className="text-xs text-muted-foreground">{s.email}</div>
                </div>
              </div>
              <div className="text-xs text-muted-foreground">{s.joined}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
