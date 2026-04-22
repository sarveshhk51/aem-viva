import { createFileRoute } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/student/tests")({
  component: TestPage,
});

interface PublishedTest {
  id: string;
  classroom_id: string;
  classroom_name: string;
  title: string;
  description: string | null;
  duration_minutes: number;
  questions_per_student: number;
  pool_size: number;
}

interface AttemptQuestion {
  id: string;
  order_index: number;
  question_id: string;
  selected_index: number | null;
  shuffled_options: string[] | null;
  // joined
  prompt: string;
  type: "mcq" | "descriptive";
  topic: string | null;
}

interface ActiveAttempt {
  id: string;
  test_id: string;
  status: "in_progress" | "paused" | "submitted" | "locked";
  ends_at: string;
  duration_minutes: number;
  title: string;
  questions: AttemptQuestion[];
}

type ViolationType = "tab_switch" | "blur" | "fullscreen_exit" | "other";

function TestPage() {
  const { user } = useAuth();
  const [tests, setTests] = useState<PublishedTest[]>([]);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [attempt, setAttempt] = useState<ActiveAttempt | null>(null);
  const [idx, setIdx] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [score, setScore] = useState<number | null>(null);
  const [violations, setViolations] = useState(0);
  const [paused, setPaused] = useState(false);
  const [locked, setLocked] = useState(false);
  const [resumePending, setResumePending] = useState(false);
  const attemptRef = useRef<ActiveAttempt | null>(null);
  const submittedRef = useRef(false);

  // Load published tests for student's classrooms
  const reloadTests = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const { data: enr } = await supabase
      .from("enrollments")
      .select("classroom_id")
      .eq("student_id", user.id);
    const ids = (enr ?? []).map((e) => e.classroom_id);
    if (ids.length === 0) {
      setTests([]);
      setLoading(false);
      return;
    }
    const { data: cls } = await supabase
      .from("classrooms")
      .select("id,name")
      .in("id", ids);
    const nameMap = new Map<string, string>();
    (cls ?? []).forEach((c) => nameMap.set(c.id, c.name));

    const { data: t } = await supabase
      .from("tests")
      .select(
        "id,classroom_id,title,description,duration_minutes,questions_per_student,pool_question_ids,status"
      )
      .in("classroom_id", ids)
      .eq("status", "published")
      .order("created_at", { ascending: false });

    setTests(
      (t ?? []).map((row) => ({
        id: row.id,
        classroom_id: row.classroom_id,
        classroom_name: nameMap.get(row.classroom_id) ?? "Classroom",
        title: row.title,
        description: row.description,
        duration_minutes: row.duration_minutes,
        questions_per_student: row.questions_per_student,
        pool_size: (row.pool_question_ids ?? []).length,
      }))
    );
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void reloadTests();
  }, [reloadTests]);

  // Realtime: refresh tests on publish events
  useEffect(() => {
    const channel = supabase
      .channel("student-tests")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tests" },
        () => {
          void reloadTests();
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [reloadTests]);

  // Keep ref in sync
  useEffect(() => {
    attemptRef.current = attempt;
  }, [attempt]);
  useEffect(() => {
    submittedRef.current = submitted;
  }, [submitted]);

  // Timer
  useEffect(() => {
    if (!attempt || submitted || locked) return;
    const tick = () => {
      const ms = new Date(attempt.ends_at).getTime() - Date.now();
      const s = Math.max(0, Math.floor(ms / 1000));
      setSecondsLeft(s);
      if (s <= 0) {
        void submitAttempt(true);
      }
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, submitted, locked]);

  // Anti-cheat
  useEffect(() => {
    if (!attempt || submitted || locked) return;

    const logViolation = async (type: ViolationType) => {
      setViolations((v) => v + 1);
      const a = attemptRef.current;
      if (!a) return;
      await supabase
        .from("violations")
        .insert({ attempt_id: a.id, type, details: { at: Date.now() } });
    };

    const triggerPause = async (type: ViolationType) => {
      const a = attemptRef.current;
      if (!a || submittedRef.current) return;
      await logViolation(type);
      setPaused(true);
      // Move attempt to paused via request_resume RPC
      const { error } = await supabase.rpc("request_resume", {
        _attempt_id: a.id,
        _reason: `Auto: ${type}`,
      });
      if (error) {
        toast.error(error.message);
      } else {
        setResumePending(true);
      }
    };

    const onVis = () => {
      if (document.hidden) void triggerPause("tab_switch");
    };
    const onBlur = () => {
      void triggerPause("blur");
    };
    const onFs = () => {
      if (!document.fullscreenElement) void triggerPause("fullscreen_exit");
    };

    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("fullscreenchange", onFs);
    };
  }, [attempt, submitted, locked]);

  // Realtime watch for resume approval / locking
  useEffect(() => {
    if (!attempt) return;
    const channel = supabase
      .channel(`attempt-${attempt.id}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "attempts",
          filter: `id=eq.${attempt.id}`,
        },
        (payload) => {
          const newRow = payload.new as { status: ActiveAttempt["status"] };
          if (newRow.status === "in_progress") {
            setPaused(false);
            setResumePending(false);
            toast.success("Resume approved by faculty.");
          } else if (newRow.status === "locked") {
            setLocked(true);
            setPaused(false);
            setResumePending(false);
            toast.error("Faculty denied resume — attempt locked.");
          }
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [attempt]);

  const startAttempt = async (test: PublishedTest) => {
    setStarting(true);
    try {
      // Try fullscreen (may be blocked in iframe — soft fail)
      try {
        await document.documentElement.requestFullscreen?.();
      } catch {
        /* ignore */
      }

      const { data: attemptId, error } = await supabase.rpc("start_attempt", {
        _test_id: test.id,
      });
      if (error || !attemptId) throw new Error(error?.message ?? "Could not start");

      const { data: attemptRow } = await supabase
        .from("attempts")
        .select("id,test_id,status,ends_at")
        .eq("id", attemptId as string)
        .single();
      if (!attemptRow) throw new Error("Attempt not found");

      const { data: aqRows } = await supabase
        .from("attempt_questions")
        .select(
          "id,order_index,question_id,selected_index,shuffled_options"
        )
        .eq("attempt_id", attemptId as string)
        .order("order_index", { ascending: true });

      const qIds = (aqRows ?? []).map((r) => r.question_id);
      const { data: qRows } = await supabase
        .from("questions")
        .select("id,prompt,type,topic")
        .in("id", qIds);
      const qMap = new Map<
        string,
        { prompt: string; type: "mcq" | "descriptive"; topic: string | null }
      >();
      (qRows ?? []).forEach((q) =>
        qMap.set(q.id, {
          prompt: q.prompt,
          type: q.type as "mcq" | "descriptive",
          topic: q.topic,
        })
      );

      const questions: AttemptQuestion[] = (aqRows ?? []).map((r) => {
        const meta = qMap.get(r.question_id);
        return {
          id: r.id,
          order_index: r.order_index,
          question_id: r.question_id,
          selected_index: r.selected_index,
          shuffled_options: Array.isArray(r.shuffled_options)
            ? (r.shuffled_options as string[])
            : null,
          prompt: meta?.prompt ?? "(missing)",
          type: meta?.type ?? "mcq",
          topic: meta?.topic ?? null,
        };
      });

      setAttempt({
        id: attemptRow.id,
        test_id: attemptRow.test_id,
        status: attemptRow.status as ActiveAttempt["status"],
        ends_at: attemptRow.ends_at,
        duration_minutes: test.duration_minutes,
        title: test.title,
        questions,
      });
      setIdx(0);
      setViolations(0);
      setPaused(false);
      setLocked(false);
      setSubmitted(false);
      setScore(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start");
    } finally {
      setStarting(false);
    }
  };

  const selectAnswer = async (aqId: string, optIdx: number) => {
    if (!attempt || paused || locked || submitted) return;
    setAttempt((a) =>
      a
        ? {
            ...a,
            questions: a.questions.map((q) =>
              q.id === aqId ? { ...q, selected_index: optIdx } : q
            ),
          }
        : a
    );
    await supabase
      .from("attempt_questions")
      .update({ selected_index: optIdx })
      .eq("id", aqId);
  };

  const submitAttempt = async (auto = false) => {
    const a = attemptRef.current;
    if (!a || submittedRef.current) return;
    submittedRef.current = true;
    setSubmitted(true);
    const { data, error } = await supabase.rpc("submit_attempt", {
      _attempt_id: a.id,
    });
    if (error) {
      toast.error(error.message);
      submittedRef.current = false;
      setSubmitted(false);
      return;
    }
    setScore(typeof data === "number" ? data : Number(data));
    if (auto) toast.info("Time's up — auto submitted.");
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        /* ignore */
      }
    }
  };

  const fmt = (s: number) =>
    `${Math.floor(s / 60)
      .toString()
      .padStart(2, "0")}:${(s % 60).toString().padStart(2, "0")}`;

  // -------- VIEWS --------

  // List view
  if (!attempt) {
    return (
      <div className="space-y-8 max-w-3xl mx-auto">
        <header>
          <p className="text-sm text-muted-foreground">Available tests</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
            My tests
          </h1>
        </header>
        {loading ? (
          <div className="rounded-3xl bg-background border border-border p-10 text-center text-sm text-muted-foreground">
            Loading…
          </div>
        ) : tests.length === 0 ? (
          <div className="rounded-3xl bg-background border border-border p-10 text-center text-sm text-muted-foreground">
            No published tests yet. Your faculty will publish tests here.
          </div>
        ) : (
          <div className="space-y-3">
            {tests.map((t) => (
              <motion.div
                key={t.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="rounded-3xl bg-background border border-border p-6 shadow-soft flex flex-wrap items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">{t.classroom_name}</p>
                  <h2 className="font-display text-xl font-semibold tracking-tight">
                    {t.title}
                  </h2>
                  {t.description && (
                    <p className="text-sm text-muted-foreground mt-1 max-w-md">
                      {t.description}
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    <span>📝 {t.questions_per_student} questions</span>
                    <span>⏱ {t.duration_minutes} min</span>
                    <span>🎲 Randomized from pool of {t.pool_size}</span>
                  </div>
                </div>
                <button
                  onClick={() => startAttempt(t)}
                  disabled={starting}
                  className="text-sm font-medium px-5 py-2.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-60"
                >
                  {starting ? "Starting…" : "Start →"}
                </button>
              </motion.div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Submitted
  if (submitted) {
    return (
      <div className="max-w-xl mx-auto py-8 text-center">
        <motion.div
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", bounce: 0.3 }}
          className="mx-auto h-20 w-20 rounded-full bg-success/15 text-success flex items-center justify-center mb-6"
        >
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none">
            <path
              d="M5 12l5 5L20 7"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </motion.div>
        <h2 className="font-display text-3xl font-semibold tracking-tight">
          Test submitted
        </h2>
        <p className="mt-2 text-muted-foreground">
          Your score has been sent to the faculty.
        </p>
        <div className="mt-8 rounded-3xl bg-background border border-border p-8">
          <div className="font-display text-6xl font-semibold tracking-tight text-gradient">
            {score !== null ? `${Math.round(score)}%` : "—"}
          </div>
        </div>
        <button
          onClick={() => {
            setAttempt(null);
            void reloadTests();
          }}
          className="mt-8 text-sm font-medium px-4 py-2.5 rounded-xl bg-background border border-border hover:border-foreground/30"
        >
          Back to tests
        </button>
      </div>
    );
  }

  // Locked
  if (locked) {
    return (
      <div className="max-w-xl mx-auto py-8 text-center">
        <div className="mx-auto h-20 w-20 rounded-full bg-destructive/15 text-destructive flex items-center justify-center mb-6">
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none">
            <path
              d="M5 11V7a7 7 0 0114 0v4M5 11h14v10H5z"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <h2 className="font-display text-3xl font-semibold tracking-tight">
          Attempt locked
        </h2>
        <p className="mt-2 text-muted-foreground">
          Your faculty denied the resume request. Please contact them.
        </p>
        <button
          onClick={() => setAttempt(null)}
          className="mt-8 text-sm font-medium px-4 py-2.5 rounded-xl bg-background border border-border"
        >
          Back to tests
        </button>
      </div>
    );
  }

  // Active
  const q = attempt.questions[idx];
  if (!q) {
    return (
      <div className="max-w-2xl mx-auto py-8 text-center text-sm text-muted-foreground">
        No questions in this attempt.
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto py-4 relative">
      <div className="flex items-center justify-between mb-6">
        <div className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{attempt.title}</span>{" "}
          · Question {idx + 1} of {attempt.questions.length}
        </div>
        <div className="flex items-center gap-3">
          {violations > 0 && (
            <span className="text-xs px-2 py-1 rounded-md bg-destructive/15 text-destructive font-medium">
              {violations} violation{violations > 1 ? "s" : ""}
            </span>
          )}
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-foreground text-primary-foreground font-mono text-sm font-semibold">
            <span className="h-1.5 w-1.5 rounded-full bg-destructive animate-pulse" />
            {fmt(secondsLeft)}
          </div>
        </div>
      </div>

      <div className="h-1 rounded-full bg-secondary mb-8 overflow-hidden">
        <motion.div
          animate={{
            width: `${((idx + 1) / attempt.questions.length) * 100}%`,
          }}
          transition={{ duration: 0.4 }}
          className="h-full bg-foreground rounded-full"
        />
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={q.id}
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -20 }}
          transition={{ duration: 0.25 }}
          className="rounded-3xl bg-background border border-border p-8 shadow-soft"
        >
          {q.topic && (
            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-accent text-accent-foreground inline-block mb-3">
              {q.topic}
            </span>
          )}
          <h2 className="font-display text-2xl font-semibold tracking-tight leading-snug">
            {q.prompt}
          </h2>

          {q.type === "mcq" && q.shuffled_options ? (
            <div className="mt-6 space-y-2">
              {q.shuffled_options.map((o, i) => {
                const selected = q.selected_index === i;
                return (
                  <button
                    key={i}
                    onClick={() => selectAnswer(q.id, i)}
                    disabled={paused}
                    className={`w-full text-left px-4 py-4 rounded-2xl border flex items-center gap-3 transition-all disabled:opacity-60 ${
                      selected
                        ? "border-foreground bg-accent/40 shadow-soft"
                        : "border-border hover:border-foreground/30 hover:bg-secondary/40"
                    }`}
                  >
                    <span
                      className={`h-7 w-7 rounded-lg flex items-center justify-center text-xs font-mono font-semibold ${
                        selected
                          ? "bg-foreground text-primary-foreground"
                          : "bg-secondary text-foreground"
                      }`}
                    >
                      {String.fromCharCode(65 + i)}
                    </span>
                    <span className="text-sm font-medium">{o}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mt-6 text-xs text-muted-foreground">
              Descriptive question — answer recorded for faculty review.
            </div>
          )}

          <div className="mt-8 flex items-center justify-between">
            <button
              onClick={() => setIdx((i) => Math.max(0, i - 1))}
              disabled={idx === 0}
              className="text-sm font-medium px-4 py-2.5 rounded-xl text-muted-foreground hover:text-foreground hover:bg-secondary disabled:opacity-40"
            >
              ← Previous
            </button>
            {idx === attempt.questions.length - 1 ? (
              <button
                onClick={() => submitAttempt(false)}
                className="inline-flex items-center gap-2 text-sm font-medium px-5 py-2.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90"
              >
                Submit test
              </button>
            ) : (
              <button
                onClick={() => setIdx((i) => i + 1)}
                className="inline-flex items-center gap-2 text-sm font-medium px-5 py-2.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90"
              >
                Next →
              </button>
            )}
          </div>
        </motion.div>
      </AnimatePresence>

      <AnimatePresence>
        {paused && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-foreground/70 backdrop-blur-md flex items-center justify-center p-6"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="max-w-md w-full rounded-3xl bg-background p-8 text-center shadow-elevated"
            >
              <div className="mx-auto h-14 w-14 rounded-full bg-destructive/15 text-destructive flex items-center justify-center mb-5">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M12 9v4m0 4h.01M10.3 3.86l-7.4 12.8A2 2 0 004.6 20h14.8a2 2 0 001.7-3.34L13.7 3.86a2 2 0 00-3.4 0z"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
              <h3 className="font-display text-xl font-semibold tracking-tight">
                Test paused
              </h3>
              <p className="mt-2 text-sm text-muted-foreground">
                A violation was detected. The timer continues. Your faculty has
                been notified — please wait for resume approval.
              </p>
              {resumePending && (
                <div className="mt-4 inline-flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse" />
                  Awaiting faculty review…
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
