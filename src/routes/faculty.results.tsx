import { createFileRoute } from "@tanstack/react-router";
import { motion } from "framer-motion";

export const Route = createFileRoute("/faculty/results")({
  component: ResultsPage,
});

const leaderboard = [
  { name: "Kabir Tandon", score: 92, time: "9:14" },
  { name: "Aarav Sharma", score: 88, time: "10:02" },
  { name: "Sneha Patel", score: 84, time: "11:30" },
  { name: "Rohan Kapoor", score: 79, time: "9:48" },
  { name: "Ishita Rao", score: 71, time: "12:55" },
  { name: "Priya Mehra", score: 65, time: "13:40" },
];

export function ResultsPage() {
  return (
    <div className="space-y-8">
      <header>
        <p className="text-sm text-muted-foreground">Results</p>
        <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
          Test analytics
        </h1>
      </header>

      <div className="grid md:grid-cols-3 gap-4">
        {[
          { label: "Average", value: "78%" },
          { label: "Highest", value: "92%" },
          { label: "Completion", value: "100%" },
        ].map((s) => (
          <div
            key={s.label}
            className="rounded-2xl bg-background border border-border p-6 shadow-soft"
          >
            <div className="text-xs text-muted-foreground">{s.label}</div>
            <div className="mt-2 font-display text-4xl font-semibold tracking-tight">
              {s.value}
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-3xl bg-background border border-border overflow-hidden">
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <h2 className="font-display font-semibold">Leaderboard</h2>
          <button className="text-xs font-medium text-muted-foreground hover:text-foreground">
            Export CSV
          </button>
        </div>
        <div className="divide-y divide-border">
          {leaderboard.map((s, i) => (
            <motion.div
              key={s.name}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              className="px-6 py-4 flex items-center gap-4"
            >
              <div
                className={`h-7 w-7 rounded-full flex items-center justify-center text-xs font-semibold ${
                  i === 0
                    ? "bg-foreground text-primary-foreground"
                    : "bg-secondary text-foreground"
                }`}
              >
                {i + 1}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium">{s.name}</div>
                <div className="text-xs text-muted-foreground">
                  Submitted in {s.time}
                </div>
              </div>
              <div className="flex items-center gap-3 w-48">
                <div className="flex-1 h-1.5 rounded-full bg-secondary overflow-hidden">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${s.score}%` }}
                    transition={{ duration: 0.8, delay: 0.2 + i * 0.05 }}
                    className="h-full bg-[var(--gradient-primary)]"
                  />
                </div>
                <div className="font-display font-semibold text-sm w-10 text-right">
                  {s.score}%
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
    </div>
  );
}
