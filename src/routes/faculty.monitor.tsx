import { createFileRoute } from "@tanstack/react-router";
import { motion } from "framer-motion";

export const Route = createFileRoute("/faculty/monitor")({
  component: MonitorPage,
});

interface StudentRow {
  name: string;
  status: "active" | "paused" | "submitted" | "violation";
  progress: number;
  detail: string;
}

const rows: StudentRow[] = [
  { name: "Aarav Sharma", status: "active", progress: 60, detail: "Q6/10 · 8:24" },
  { name: "Priya Mehra", status: "violation", progress: 40, detail: "Tab switch detected" },
  { name: "Rohan Kapoor", status: "active", progress: 80, detail: "Q8/10 · 5:11" },
  { name: "Ishita Rao", status: "paused", progress: 50, detail: "Awaiting approval" },
  { name: "Kabir Tandon", status: "submitted", progress: 100, detail: "Score: 92%" },
  { name: "Sneha Patel", status: "active", progress: 30, detail: "Q3/10 · 11:42" },
];

const statusStyles: Record<StudentRow["status"], string> = {
  active: "bg-success/15 text-success",
  paused: "bg-warning/20 text-warning-foreground",
  submitted: "bg-primary/15 text-primary",
  violation: "bg-destructive/15 text-destructive",
};

export function MonitorPage() {
  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Live monitoring</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
            Test in progress
          </h1>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="h-2 w-2 rounded-full bg-success animate-pulse" />
          <span className="text-muted-foreground">6 students · 14:00 remaining</span>
        </div>
      </header>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "Active", value: "3", color: "text-success" },
          { label: "Paused", value: "1", color: "text-warning-foreground" },
          { label: "Violations", value: "1", color: "text-destructive" },
          { label: "Submitted", value: "1", color: "text-primary" },
        ].map((s) => (
          <div
            key={s.label}
            className="rounded-2xl bg-background border border-border p-5 shadow-soft"
          >
            <div className="text-xs text-muted-foreground">{s.label}</div>
            <div
              className={`mt-2 font-display text-3xl font-semibold tracking-tight ${s.color}`}
            >
              {s.value}
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-3xl bg-background border border-border overflow-hidden">
        <div className="px-6 py-4 border-b border-border">
          <h2 className="font-display font-semibold">Students</h2>
        </div>
        <div className="divide-y divide-border">
          {rows.map((r, i) => (
            <motion.div
              key={r.name}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.04 }}
              className="px-6 py-4 flex items-center gap-4"
            >
              <div className="h-9 w-9 rounded-full bg-accent text-accent-foreground text-sm font-semibold flex items-center justify-center flex-shrink-0">
                {r.name.charAt(0)}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-3 mb-1.5">
                  <div className="text-sm font-medium truncate">{r.name}</div>
                  <span
                    className={`text-xs font-medium px-2 py-0.5 rounded-full ${statusStyles[r.status]}`}
                  >
                    {r.status}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex-1 h-1.5 rounded-full bg-secondary overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${r.progress}%` }}
                      transition={{ duration: 0.8, delay: 0.1 + i * 0.04 }}
                      className={`h-full rounded-full ${
                        r.status === "violation"
                          ? "bg-destructive"
                          : r.status === "paused"
                            ? "bg-warning"
                            : "bg-foreground"
                      }`}
                    />
                  </div>
                  <span className="text-xs text-muted-foreground w-32 text-right">
                    {r.detail}
                  </span>
                </div>
              </div>
              {(r.status === "paused" || r.status === "violation") && (
                <button className="text-xs font-medium px-3 py-1.5 rounded-lg bg-foreground text-primary-foreground hover:opacity-90">
                  Approve resume
                </button>
              )}
            </motion.div>
          ))}
        </div>
      </div>
    </div>
  );
}
