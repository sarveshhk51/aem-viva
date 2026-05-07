import { createFileRoute } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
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
  results_published_at: string | null;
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
  faculty_remark: string | null;
  remarkDraft: string;
  remarkSaving?: boolean;
  remarkSaved?: boolean;
}

interface AnswerRow {
  id: string;
  attempt_id: string;
  order_index: number;
  question_id: string;
  prompt: string;
  topic: string | null;
  model_answer: string | null;
  transcript: string | null;
  ai_score: number | null;
  ai_feedback: string | null;
  faculty_score: number | null;
  faculty_remark: string | null;
  marks_awarded: number | null;
  max_marks: number;
}

function ResultsPage() {
  const { user } = useAuth();
  const [tests, setTests] = useState<TestRow[]>([]);
  const [activeTest, setActiveTest] = useState<TestRow | null>(null);
  const [attempts, setAttempts] = useState<AttemptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [openStudent, setOpenStudent] = useState<string | null>(null);
  const [answers, setAnswers] = useState<AnswerRow[]>([]);
  const [loadingAnswers, setLoadingAnswers] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);

  const togglePublish = async () => {
    if (!activeTest) return;
    const willPublish = !activeTest.results_published_at;
    if (willPublish) {
      const missing = attempts.filter(
        (a) => a.status === "submitted" && !(a.faculty_remark && a.faculty_remark.trim()),
      );
      if (missing.length > 0) {
        toast.error(`Add an overall remark for ${missing.length} student(s) before publishing.`);
        return;
      }
    } else if (!window.confirm("Hide results from students?")) {
      return;
    }
    setPublishing(true);
    try {
      const { data, error } = await supabase.rpc("publish_test_results", {
        _test_id: activeTest.id,
        _publish: willPublish,
      });
      if (error) throw error;
      const ts = (data as string | null) ?? null;
      setActiveTest({
        ...activeTest,
        results_published_at: willPublish ? (ts ?? new Date().toISOString()) : null,
      });
      setTests((prev) =>
        prev.map((t) =>
          t.id === activeTest.id
            ? { ...t, results_published_at: willPublish ? (ts ?? new Date().toISOString()) : null }
            : t,
        ),
      );
      toast.success(willPublish ? "Results published to students." : "Results hidden.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setPublishing(false);
    }
  };

  const clearLogs = async () => {
    if (!activeTest) return;
    if (!window.confirm("Delete all violation and proctor detection logs for this test?")) return;
    setClearingLogs(true);
    try {
      const { data, error } = await supabase.rpc("clear_test_logs", { _test_id: activeTest.id });
      if (error) throw error;
      const r = data as { violations?: number; proctor_events?: number } | null;
      toast.success(
        `Cleared ${r?.violations ?? 0} violations and ${r?.proctor_events ?? 0} detections.`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setClearingLogs(false);
    }
  };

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
        .select("id,title,classroom_id,created_at,results_published_at")
        .in("classroom_id", classIds)
        .order("created_at", { ascending: false });
      if (cancelled) return;
      const rows: TestRow[] = (t ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        classroom_id: row.classroom_id,
        classroom_name: clsMap.get(row.classroom_id) ?? "Classroom",
        results_published_at: row.results_published_at,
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
          "id,student_id,status,score_pct,correct_count,total_questions,submitted_at,started_at,faculty_remark",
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
          faculty_remark: a.faculty_remark ?? null,
          remarkDraft: a.faculty_remark ?? "",
        })),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTest]);

  const loadAnswers = async (attemptId: string) => {
    setLoadingAnswers(true);
    const { data: aqs } = await supabase
      .from("attempt_questions")
      .select(
        "id,attempt_id,order_index,question_id,transcript,ai_score,ai_feedback,faculty_score,faculty_remark,marks_awarded,max_marks_snapshot,prompt_snapshot,topic_snapshot,model_answer_snapshot",
      )
      .eq("attempt_id", attemptId)
      .order("order_index", { ascending: true });
    setAnswers(
      (aqs ?? []).map((a) => ({
        id: a.id,
        attempt_id: a.attempt_id,
        order_index: a.order_index,
        question_id: a.question_id,
        prompt: a.prompt_snapshot ?? "(missing)",
        topic: a.topic_snapshot ?? null,
        model_answer: a.model_answer_snapshot ?? null,
        transcript: a.transcript,
        ai_score: a.ai_score === null ? null : Number(a.ai_score),
        ai_feedback: a.ai_feedback,
        faculty_score: a.faculty_score === null ? null : Number(a.faculty_score),
        faculty_remark: a.faculty_remark,
        marks_awarded: a.marks_awarded === null ? null : Number(a.marks_awarded),
        max_marks: Number(a.max_marks_snapshot ?? 10),
      })),
    );
    setLoadingAnswers(false);
  };

  const openAttempt = async (a: AttemptRow) => {
    setOpenStudent(a.id);
    await loadAnswers(a.id);
  };

  const updateAnswer = (id: string, patch: Partial<AnswerRow>) =>
    setAnswers((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const [savingMap, setSavingMap] = useState<Record<string, "saving" | "saved" | undefined>>({});

  const saveOverride = async (a: AnswerRow) => {
    setSavingMap((m) => ({ ...m, [a.id]: "saving" }));
    try {
      const { data, error } = await supabase.rpc("save_attempt_question_score", {
        _aq_id: a.id,
        _faculty_score: a.faculty_score as unknown as number,
        _faculty_remark: (a.faculty_remark ?? "") as string,
      });
      if (error) throw error;
      const r = data as {
        marks_awarded: number;
        score_pct: number;
        correct_count: number;
        attempt_id: string;
      } | null;
      if (r) {
        updateAnswer(a.id, { marks_awarded: Number(r.marks_awarded) });
        // Reflect new attempt totals locally (also arrives via realtime)
        setAttempts((prev) =>
          prev.map((row) =>
            row.id === r.attempt_id
              ? { ...row, score_pct: Number(r.score_pct), correct_count: r.correct_count }
              : row,
          ),
        );
      }
      setSavingMap((m) => ({ ...m, [a.id]: "saved" }));
      setTimeout(() => setSavingMap((m) => ({ ...m, [a.id]: undefined })), 1500);
    } catch (e) {
      setSavingMap((m) => ({ ...m, [a.id]: undefined }));
      toast.error(e instanceof Error ? e.message : "Failed to update marks");
    }
  };

  // Debounced overall remark save
  const remarkTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const queueRemarkSave = (attemptId: string, value: string) => {
    setAttempts((prev) =>
      prev.map((r) => (r.id === attemptId ? { ...r, remarkDraft: value, remarkSaved: false } : r)),
    );
    if (remarkTimers.current[attemptId]) clearTimeout(remarkTimers.current[attemptId]);
    remarkTimers.current[attemptId] = setTimeout(async () => {
      setAttempts((prev) =>
        prev.map((r) => (r.id === attemptId ? { ...r, remarkSaving: true } : r)),
      );
      const { error } = await supabase.rpc("set_attempt_remark", {
        _attempt_id: attemptId,
        _remark: value,
      });
      setAttempts((prev) =>
        prev.map((r) =>
          r.id === attemptId
            ? {
                ...r,
                remarkSaving: false,
                remarkSaved: !error,
                faculty_remark: error ? r.faculty_remark : value.trim() || null,
              }
            : r,
        ),
      );
      if (error) toast.error(error.message);
      else
        setTimeout(
          () =>
            setAttempts((prev) =>
              prev.map((r) => (r.id === attemptId ? { ...r, remarkSaved: false } : r)),
            ),
          1500,
        );
    }, 500);
  };

  const exportToExcel = async () => {
    if (!activeTest || attempts.length === 0) return;
    setExporting(true);
    try {
      // Lazy-load xlsx to keep main bundle small
      const XLSX = await import("xlsx");

      // Pull every answer for every attempt in this test (single round trip).
      const attemptIds = attempts.map((a) => a.id);
      const { data: aqs } = await supabase
        .from("attempt_questions")
        .select(
          "id,attempt_id,order_index,question_id,transcript,ai_score,ai_feedback,faculty_score,faculty_remark,marks_awarded,max_marks_snapshot,prompt_snapshot,topic_snapshot,model_answer_snapshot",
        )
        .in("attempt_id", attemptIds)
        .order("order_index", { ascending: true });
      const attMap = new Map(attempts.map((a) => [a.id, a]));

      // Sheet 1: summary
      const summary = attempts.map((a, i) => ({
        Rank: i + 1,
        Student: a.student_name,
        Status: a.status,
        "Score %": a.score_pct === null ? "" : Math.round(Number(a.score_pct)),
        "Questions Answered": a.total_questions,
        "Submitted At": a.submitted_at ?? "",
      }));

      // Sheet 2: per-answer detail
      const detail = (aqs ?? []).map((a) => {
        const att = attMap.get(a.attempt_id);
        const finalScore =
          a.faculty_score !== null
            ? Number(a.faculty_score)
            : a.ai_score !== null
              ? Number(a.ai_score)
              : null;
        const maxMarks = Number(a.max_marks_snapshot ?? 10);
        return {
          Student: att?.student_name ?? "",
          "Q#": a.order_index + 1,
          Topic: a.topic_snapshot ?? "",
          Question: a.prompt_snapshot ?? "",
          "Student Answer": a.transcript ?? "",
          "Model Answer": a.model_answer_snapshot ?? "",
          "AI Score %": a.ai_score === null ? "" : Math.round(Number(a.ai_score)),
          "Final Score %": finalScore === null ? "" : Math.round(finalScore),
          "Marks Awarded":
            a.marks_awarded !== null
              ? Number(a.marks_awarded)
              : finalScore === null
                ? ""
                : finalScore >= 75
                  ? maxMarks
                  : finalScore >= 60
                    ? maxMarks / 2
                    : 0,
          "Max Marks": maxMarks,
          "AI Feedback": a.ai_feedback ?? "",
          "Faculty Remark": a.faculty_remark ?? "",
        };
      });

      const wb = XLSX.utils.book_new();
      const wsSummary = XLSX.utils.json_to_sheet(summary);
      const wsDetail = XLSX.utils.json_to_sheet(detail);
      // Reasonable column widths
      wsDetail["!cols"] = [
        { wch: 22 },
        { wch: 4 },
        { wch: 18 },
        { wch: 50 },
        { wch: 50 },
        { wch: 50 },
        { wch: 10 },
        { wch: 12 },
        { wch: 14 },
        { wch: 10 },
        { wch: 40 },
        { wch: 30 },
      ];
      XLSX.utils.book_append_sheet(wb, wsSummary, "Summary");
      XLSX.utils.book_append_sheet(wb, wsDetail, "Detailed Answers");

      const safeTitle = activeTest.title.replace(/[^a-z0-9-_ ]/gi, "").trim() || "results";
      const stamp = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(wb, `${safeTitle} — ${stamp}.xlsx`);
      toast.success("Excel exported.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(false);
    }
  };

  const stats = useMemo(() => {
    const submitted = attempts.filter((a) => a.status === "submitted" && a.score_pct !== null);
    const scores = submitted.map((a) => Number(a.score_pct));
    const avg = scores.length
      ? Math.round((scores.reduce((s, n) => s + n, 0) / scores.length) * 10) / 10
      : 0;
    const high = scores.length ? Math.max(...scores) : 0;
    const completion = attempts.length ? Math.round((submitted.length / attempts.length) * 100) : 0;
    return { avg, high, completion, submittedCount: submitted.length };
  }, [attempts]);

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Results</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
            Viva analytics
          </h1>
        </div>
        {tests.length > 0 && (
          <div className="flex items-center gap-2">
            <select
              value={activeTest?.id ?? ""}
              onChange={(e) => {
                setOpenStudent(null);
                setActiveTest(tests.find((t) => t.id === e.target.value) ?? null);
              }}
              className="px-4 py-2.5 rounded-xl bg-background border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
            >
              {tests.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} · {t.classroom_name}
                </option>
              ))}
            </select>
            <button
              onClick={() => void togglePublish()}
              disabled={!activeTest || publishing}
              className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2.5 rounded-xl border border-border bg-background hover:bg-secondary disabled:opacity-40 transition-colors"
            >
              {publishing
                ? "…"
                : activeTest?.results_published_at
                  ? "Unpublish results"
                  : "Publish results"}
            </button>
            <button
              onClick={() => void clearLogs()}
              disabled={!activeTest || clearingLogs}
              className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2.5 rounded-xl border border-destructive/40 text-destructive hover:bg-destructive/10 disabled:opacity-40 transition-colors"
            >
              {clearingLogs ? "Clearing…" : "Clear logs"}
            </button>
            <button
              onClick={() => void exportToExcel()}
              disabled={exporting || attempts.length === 0}
              className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-40 transition-opacity"
            >
              {exporting ? (
                <>
                  <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-primary-foreground/40 border-t-primary-foreground animate-spin" />
                  Exporting…
                </>
              ) : (
                <>↓ Export Excel</>
              )}
            </button>
          </div>
        )}
      </header>

      {loading ? (
        <Card text="Loading…" />
      ) : tests.length === 0 ? (
        <Card text="No tests yet. Publish a test from the Generate page." />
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
            <div className="px-6 py-4 border-b border-border">
              <h2 className="font-display font-semibold">Leaderboard</h2>
            </div>
            {attempts.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-muted-foreground">
                No attempts yet for this test.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {attempts.map((a, i) => (
                  <div key={a.id}>
                    <motion.button
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: i * 0.03 }}
                      onClick={() => (openStudent === a.id ? setOpenStudent(null) : openAttempt(a))}
                      className="w-full px-6 py-4 flex items-center gap-4 hover:bg-secondary/40 transition-colors text-left"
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
                            ? `${a.total_questions} questions answered`
                            : a.status.replace("_", " ")}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 w-48">
                        <div className="flex-1 h-1.5 rounded-full bg-secondary overflow-hidden">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${Number(a.score_pct ?? 0)}%` }}
                            transition={{ duration: 0.6, delay: 0.1 + i * 0.04 }}
                            className="h-full bg-[var(--gradient-primary)]"
                          />
                        </div>
                        <div className="font-display font-semibold text-sm w-12 text-right">
                          {a.score_pct !== null ? `${Math.round(Number(a.score_pct))}%` : "—"}
                        </div>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {openStudent === a.id ? "▴" : "▾"}
                      </span>
                    </motion.button>

                    {openStudent === a.id && (
                      <div className="px-6 py-5 border-t border-border bg-surface/50 space-y-3">
                        <div className="rounded-2xl bg-background border border-border p-4">
                          <label className="text-xs font-medium text-muted-foreground flex items-center justify-between">
                            <span>
                              Overall remark <span className="text-destructive">*</span> (required
                              to publish)
                            </span>
                            <span className="text-[10px]">
                              {a.remarkSaving
                                ? "Saving…"
                                : a.remarkSaved
                                  ? "✓ Saved"
                                  : a.faculty_remark
                                    ? "Saved"
                                    : "Not set"}
                            </span>
                          </label>
                          <textarea
                            value={a.remarkDraft}
                            onChange={(e) => queueRemarkSave(a.id, e.target.value)}
                            placeholder="Summary remark for this student (e.g. strong on theory, weak on examples)"
                            rows={2}
                            className="mt-2 w-full px-3 py-2 rounded-lg bg-background border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                          />
                        </div>
                        {loadingAnswers ? (
                          <div className="text-sm text-muted-foreground">Loading answers…</div>
                        ) : answers.length === 0 ? (
                          <div className="text-sm text-muted-foreground">No answers recorded.</div>
                        ) : (
                          answers.map((ans) => (
                            <AnswerCard
                              key={ans.id}
                              answer={ans}
                              saving={savingMap[ans.id]}
                              onChange={(patch) => updateAnswer(ans.id, patch)}
                              onSave={() => saveOverride(ans)}
                            />
                          ))
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function AnswerCard({
  answer,
  onChange,
  onSave,
  saving,
}: {
  answer: AnswerRow;
  onChange: (patch: Partial<AnswerRow>) => void;
  onSave: () => void;
  saving?: "saving" | "saved";
}) {
  const aiScore = answer.ai_score ?? 0;
  return (
    <div className="rounded-2xl bg-background border border-border p-5">
      <div className="flex items-center justify-between gap-3 mb-2">
        <div className="text-xs text-muted-foreground">
          Q{answer.order_index + 1}
          {answer.topic ? ` · ${answer.topic}` : ""}
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-medium">
            AI {Math.round(aiScore)}%
          </span>
          {answer.faculty_score !== null && (
            <span className="px-2 py-0.5 rounded-full bg-foreground text-primary-foreground font-medium">
              Final {Math.round(answer.faculty_score)}%
            </span>
          )}
          {answer.marks_awarded !== null && (
            <span className="px-2 py-0.5 rounded-full bg-success/15 text-success font-medium">
              {answer.marks_awarded} / {answer.max_marks} marks
            </span>
          )}
        </div>
      </div>
      <p className="text-sm font-medium">{answer.prompt}</p>

      <div className="mt-3 grid md:grid-cols-2 gap-3">
        <div className="rounded-xl bg-surface border border-border p-3">
          <div className="text-xs font-medium text-muted-foreground mb-1">Student answer</div>
          <p className="text-sm whitespace-pre-wrap">
            {answer.transcript || (
              <span className="text-muted-foreground italic">— no spoken response —</span>
            )}
          </p>
        </div>
        <div className="rounded-xl bg-surface border border-border p-3">
          <div className="text-xs font-medium text-muted-foreground mb-1">Model answer</div>
          <p className="text-sm whitespace-pre-wrap">{answer.model_answer ?? "—"}</p>
        </div>
      </div>

      {answer.ai_feedback && (
        <div className="mt-3 text-xs text-muted-foreground italic">
          AI feedback: {answer.ai_feedback}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="text-xs text-muted-foreground">Override:</label>
        <input
          type="number"
          min={0}
          max={100}
          value={answer.faculty_score ?? ""}
          onChange={(e) =>
            onChange({
              faculty_score: e.target.value === "" ? null : Number(e.target.value),
            })
          }
          placeholder={`${Math.round(aiScore)}`}
          className="w-20 px-3 py-1.5 rounded-lg bg-background border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
        />
        <input
          type="text"
          value={answer.faculty_remark ?? ""}
          onChange={(e) => onChange({ faculty_remark: e.target.value })}
          placeholder="Remark (optional)"
          className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-background border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
        />
        <button
          onClick={onSave}
          disabled={saving === "saving"}
          className="text-xs font-medium px-3 py-1.5 rounded-lg bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          {saving === "saving" ? "Saving…" : saving === "saved" ? "✓ Saved" : "Save"}
        </button>
      </div>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl bg-background border border-border p-6 shadow-soft">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-2 font-display text-4xl font-semibold tracking-tight">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

function Card({ text }: { text: string }) {
  return (
    <div className="rounded-3xl bg-background border border-border p-10 text-center text-sm text-muted-foreground">
      {text}
    </div>
  );
}
