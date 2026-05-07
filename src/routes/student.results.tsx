import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { BarChart3, ArrowRight, Trophy } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/student/results")({
  head: () => ({
    meta: [
      { title: "Results — VivaAI" },
      { name: "description", content: "Your past viva attempts and AI evaluation scores." },
    ],
  }),
  component: ResultsPage,
});

interface ResultRow {
  id: string;
  test_id: string;
  test_title: string;
  classroom_name: string;
  score_pct: number | null;
  status: string;
  submitted_at: string | null;
  total_questions: number;
  correct_count: number | null;
  auto_submitted: boolean;
  auto_submit_reason: string | null;
  results_published: boolean;
  faculty_remark: string | null;
}

function ResultsPage() {
  const { user } = useAuth();
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const { data: attempts } = await supabase
      .from("attempts")
      .select(
        "id,test_id,score_pct,status,submitted_at,total_questions,correct_count,auto_submitted,auto_submit_reason,faculty_remark",
      )
      .eq("student_id", user.id)
      .order("submitted_at", { ascending: false, nullsFirst: false });

    const testIds = Array.from(new Set((attempts ?? []).map((a) => a.test_id)));
    const { data: tests } = testIds.length
      ? await supabase
          .from("tests")
          .select("id,title,classroom_id,results_published_at")
          .in("id", testIds)
      : {
          data: [] as {
            id: string;
            title: string;
            classroom_id: string;
            results_published_at: string | null;
          }[],
        };
    const classroomIds = Array.from(new Set((tests ?? []).map((t) => t.classroom_id)));
    const { data: cls } = classroomIds.length
      ? await supabase.from("classrooms").select("id,name").in("id", classroomIds)
      : { data: [] as { id: string; name: string }[] };
    const tMap = new Map((tests ?? []).map((t) => [t.id, t]));
    const cMap = new Map((cls ?? []).map((c) => [c.id, c.name]));

    setRows(
      (attempts ?? []).map((a) => {
        const t = tMap.get(a.test_id);
        const published = !!t?.results_published_at;
        return {
          id: a.id,
          test_id: a.test_id,
          test_title: t?.title ?? "Viva",
          classroom_name: t ? (cMap.get(t.classroom_id) ?? "Classroom") : "Classroom",
          score_pct: published ? (a.score_pct === null ? null : Number(a.score_pct)) : null,
          status: a.status,
          submitted_at: a.submitted_at,
          total_questions: a.total_questions,
          correct_count: published ? a.correct_count : null,
          auto_submitted: a.auto_submitted,
          auto_submit_reason: a.auto_submit_reason,
          results_published: published,
          faculty_remark: published ? (a.faculty_remark ?? null) : null,
        };
      }),
    );
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  // Realtime: refresh whenever any of my attempts change (faculty editing marks)
  // or any of my tests are published/unpublished.
  useEffect(() => {
    if (!user) return;
    const ch = supabase
      .channel(`student-results-${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "attempts",
          filter: `student_id=eq.${user.id}`,
        },
        () => void load(),
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "tests" },
        () => void load(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [user, load]);

  const submitted = rows.filter((r) => r.status === "submitted" && r.results_published);
  const best = submitted.reduce(
    (acc, r) => (r.score_pct !== null && r.score_pct > acc ? r.score_pct : acc),
    0,
  );
  const avg =
    submitted.length === 0
      ? 0
      : Math.round(submitted.reduce((s, r) => s + (r.score_pct ?? 0), 0) / submitted.length);

  return (
    <div className="space-y-8">
      <header>
        <p className="text-sm text-muted-foreground">Your performance</p>
        <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight mt-1">
          Results
        </h1>
      </header>

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat icon={<BarChart3 className="h-4 w-4" />} label="Attempts" value={rows.length} />
        <Stat
          icon={<Trophy className="h-4 w-4" />}
          label="Best score"
          value={`${Math.round(best)}%`}
        />
        <Stat icon={<BarChart3 className="h-4 w-4" />} label="Average" value={`${avg}%`} />
      </div>

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-20 rounded-2xl bg-muted animate-pulse" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-3xl glass-strong border border-border/60 p-12 text-center">
          <h2 className="font-display text-xl font-semibold tracking-tight">No attempts yet</h2>
          <p className="mt-2 text-sm text-muted-foreground max-w-md mx-auto">
            Once you complete a viva, your scores and AI feedback will appear here.
          </p>
          <Link
            to="/student/tests"
            preload="intent"
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-foreground text-primary-foreground text-sm font-medium hover:opacity-90"
          >
            Browse exams <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((r, i) => (
            <motion.div
              key={r.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04, duration: 0.3 }}
              className="rounded-2xl bg-card border border-border/60 p-5 shadow-soft flex flex-wrap items-center justify-between gap-4 card-lift"
            >
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  {r.classroom_name}
                </p>
                <h3 className="font-display text-lg font-semibold tracking-tight truncate">
                  {r.test_title}
                </h3>
                <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <span>
                    {r.status === "submitted" && !r.results_published
                      ? `${r.total_questions} questions`
                      : `${r.correct_count ?? 0}/${r.total_questions} correct`}
                  </span>
                  {r.submitted_at && <span>{new Date(r.submitted_at).toLocaleString()}</span>}
                  {r.auto_submitted && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-destructive/10 text-destructive">
                      Auto-submitted{r.auto_submit_reason ? `: ${r.auto_submit_reason}` : ""}
                    </span>
                  )}
                </div>
                {r.faculty_remark && (
                  <p className="mt-2 text-sm text-foreground/80 italic">
                    “{r.faculty_remark}”{" "}
                    <span className="not-italic text-xs text-muted-foreground">— Faculty</span>
                  </p>
                )}
              </div>
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  {r.status === "submitted" && !r.results_published ? "Status" : "Score"}
                </div>
                <div className="font-display text-2xl font-semibold text-gradient">
                  {r.status !== "submitted" ? (
                    "—"
                  ) : !r.results_published ? (
                    <span className="text-base text-muted-foreground italic">Result Pending</span>
                  ) : r.score_pct !== null ? (
                    `${Math.round(r.score_pct)}%`
                  ) : (
                    "—"
                  )}
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
}) {
  return (
    <div className="rounded-2xl glass border border-border/60 p-4 flex items-center justify-between">
      <div>
        <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div>
        <div className="font-display text-2xl font-semibold tracking-tight mt-0.5">{value}</div>
      </div>
      <div className="h-10 w-10 rounded-xl bg-[var(--gradient-primary)] text-primary-foreground flex items-center justify-center shadow-soft">
        {icon}
      </div>
    </div>
  );
}
