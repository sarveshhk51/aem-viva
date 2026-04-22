import { createFileRoute } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, displayName, type Profile } from "@/lib/auth";

export const Route = createFileRoute("/faculty/results")({
  component: ResultsPage,
});

interface TestRow {
  id: string;
  title: string;
  classroom_id: string;
  classroom_name: string;
}

interface AttemptRow {
  id: string;
  student_id: string;
  status: string;
  score_pct: number | null;
  correct_count: number | null;
  total_questions: number;
  submitted_at: string | null;
  started_at: string;
  student_name: string;
}

function ResultsPage() {
  const { user } = useAuth();
  const [tests, setTests] = useState<TestRow[]>([]);
  const [activeTest, setActiveTest] = useState<TestRow | null>(null);
  const [attempts, setAttempts] = useState<AttemptRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      const { data: cls } = await supabase
        .from("classrooms")
        .select("id,name")
        .eq("faculty_id", user.id);
      const clsMap = new Map<string, string>();
      (cls ?? []).forEach((c) => clsMap.set(c.id, c.name));
      const classIds = Array.from(clsMap.keys());
      if (classIds.length === 0) {
        if (!cancelled) {
          setTests([]);
          setLoading(false);
        }
        return;
      }
      const { data: t } = await supabase
        .from("tests")
        .select("id,title,classroom_id,created_at")
        .in("classroom_id", classIds)
        .order("created_at", { ascending: false });
      if (cancelled) return;
      const rows: TestRow[] = (t ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        classroom_id: row.classroom_id,
        classroom_name: clsMap.get(row.classroom_id) ?? "Classroom",
      }));
      setTests(rows);
      setActiveTest(rows[0] ?? null);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    if (!activeTest) {
      setAttempts([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data: atts } = await supabase
        .from("attempts")
        .select(
          "id,student_id,status,score_pct,correct_count,total_questions,submitted_at,started_at"
        )
        .eq("test_id", activeTest.id)
        .order("score_pct", { ascending: false, nullsFirst: false });
      const ids = Array.from(new Set((atts ?? []).map((a) => a.student_id)));
      const map = new Map<string, Profile>();
      if (ids.length > 0) {
        const { data: profs } = await supabase
          .from("profiles")
          .select("id,email,full_name,avatar_url")
          .in("id", ids);
        (profs ?? []).forEach((p) => map.set(p.id, p as Profile));
      }
      if (cancelled) return;
      setAttempts(
        (atts ?? []).map((a) => ({
          ...a,
          student_name: displayName(map.get(a.student_id) ?? null),
        }))
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTest]);

  const stats = useMemo(() => {
    const submitted = attempts.filter(
      (a) => a.status === "submitted" && a.score_pct !== null
    );
    const scores = submitted.map((a) => Number(a.score_pct));
    const avg = scores.length
      ? Math.round((scores.reduce((s, n) => s + n, 0) / scores.length) * 10) /
        10
      : 0;
    const high = scores.length ? Math.max(...scores) : 0;
    const completion = attempts.length
      ? Math.round((submitted.length / attempts.length) * 100)
      : 0;
    return { avg, high, completion, submittedCount: submitted.length };
  }, [attempts]);

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Results</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
            Test analytics
          </h1>
        </div>
        {tests.length > 0 && (
          <select
            value={activeTest?.id ?? ""}
            onChange={(e) =>
              setActiveTest(tests.find((t) => t.id === e.target.value) ?? null)
            }
            className="px-4 py-2.5 rounded-xl bg-background border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
          >
            {tests.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} · {t.classroom_name}
              </option>
            ))}
          </select>
        )}
      </header>

      {loading ? (
        <div className="rounded-3xl bg-background border border-border p-10 text-center text-sm text-muted-foreground">
          Loading…
        </div>
      ) : tests.length === 0 ? (
        <div className="rounded-3xl bg-background border border-border p-10 text-center text-sm text-muted-foreground">
          No tests yet. Publish a test from the Generate page.
        </div>
      ) : (
        <>
          <div className="grid md:grid-cols-3 gap-4">
            <Stat label="Average score" value={`${stats.avg}%`} />
            <Stat label="Highest" value={`${stats.high}%`} />
            <Stat
              label="Completion"
              value={`${stats.completion}%`}
              sub={`${stats.submittedCount} of ${attempts.length}`}
            />
          </div>

          <div className="rounded-3xl bg-background border border-border overflow-hidden">
            <div className="px-6 py-4 border-b border-border flex items-center justify-between">
              <h2 className="font-display font-semibold">Leaderboard</h2>
            </div>
            {attempts.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-muted-foreground">
                No attempts yet for this test.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {attempts.map((a, i) => (
                  <motion.div
                    key={a.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.03 }}
                    className="px-6 py-4 flex items-center gap-4"
                  >
                    <div
                      className={`h-7 w-7 rounded-full flex items-center justify-center text-xs font-semibold ${
                        i === 0 && a.status === "submitted"
                          ? "bg-foreground text-primary-foreground"
                          : "bg-secondary text-foreground"
                      }`}
                    >
                      {i + 1}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium">{a.student_name}</div>
                      <div className="text-xs text-muted-foreground">
                        {a.status === "submitted"
                          ? `${a.correct_count ?? 0}/${a.total_questions} correct`
                          : a.status.replace("_", " ")}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 w-48">
                      <div className="flex-1 h-1.5 rounded-full bg-secondary overflow-hidden">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{
                            width: `${Number(a.score_pct ?? 0)}%`,
                          }}
                          transition={{ duration: 0.6, delay: 0.1 + i * 0.04 }}
                          className="h-full bg-[var(--gradient-primary)]"
                        />
                      </div>
                      <div className="font-display font-semibold text-sm w-12 text-right">
                        {a.score_pct !== null
                          ? `${Math.round(Number(a.score_pct))}%`
                          : "—"}
                      </div>
                    </div>
                  </motion.div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-2xl bg-background border border-border p-6 shadow-soft">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-2 font-display text-4xl font-semibold tracking-tight">
        {value}
      </div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}
