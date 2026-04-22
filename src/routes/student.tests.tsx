import { createFileRoute } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useEffect, useState } from "react";

export const Route = createFileRoute("/student/tests")({
  component: TestPage,
});

interface MCQ {
  id: string;
  text: string;
  options: string[];
  correct: number;
}

const pool: MCQ[] = [
  {
    id: "q1",
    text: "What is the role of an activation function in a neural network?",
    options: [
      "Reduce dataset size",
      "Introduce non-linearity to learn complex mappings",
      "Initialize weights randomly",
      "Print outputs to logs",
    ],
    correct: 1,
  },
  {
    id: "q2",
    text: "Backpropagation primarily computes:",
    options: [
      "Forward predictions",
      "Final accuracy",
      "Gradients of the loss with respect to weights",
      "Loss value only",
    ],
    correct: 2,
  },
  {
    id: "q3",
    text: "Why does Adam often outperform vanilla SGD on sparse gradients?",
    options: [
      "It uses larger batches",
      "It removes momentum",
      "It uses a fixed learning rate",
      "Adaptive per-parameter learning rates",
    ],
    correct: 3,
  },
  {
    id: "q4",
    text: "Dropout helps prevent overfitting by:",
    options: [
      "Randomly disabling units during training",
      "Increasing learning rate",
      "Adding more layers",
      "Pruning the dataset",
    ],
    correct: 0,
  },
  {
    id: "q5",
    text: "Batch normalization mainly helps by:",
    options: [
      "Reducing model size",
      "Stabilizing and accelerating training",
      "Eliminating the need for activations",
      "Removing the loss function",
    ],
    correct: 1,
  },
];

function TestPage() {
  const [started, setStarted] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [violations, setViolations] = useState(0);
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [secondsLeft, setSecondsLeft] = useState(15 * 60);

  useEffect(() => {
    if (!started || submitted) return;
    const onVis = () => {
      if (document.hidden) {
        setPaused(true);
        setViolations((v) => v + 1);
      }
    };
    const onBlur = () => {
      setPaused(true);
      setViolations((v) => v + 1);
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
    };
  }, [started, submitted]);

  useEffect(() => {
    if (!started || submitted) return;
    const t = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          setSubmitted(true);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [started, submitted]);

  const start = async () => {
    try {
      await document.documentElement.requestFullscreen?.();
    } catch {
      // ignore — browsers may block
    }
    setStarted(true);
  };

  const select = (qid: string, optIdx: number) =>
    setAnswers((a) => ({ ...a, [qid]: optIdx }));

  const next = () => {
    if (idx < pool.length - 1) setIdx(idx + 1);
    else setSubmitted(true);
  };
  const prev = () => idx > 0 && setIdx(idx - 1);

  const score =
    (pool.reduce((acc, q) => (answers[q.id] === q.correct ? acc + 1 : acc), 0) /
      pool.length) *
    100;

  const fmt = (s: number) =>
    `${Math.floor(s / 60)
      .toString()
      .padStart(2, "0")}:${(s % 60).toString().padStart(2, "0")}`;

  // PRE-START
  if (!started && !submitted) {
    return (
      <div className="max-w-2xl mx-auto py-8">
        <header className="mb-6">
          <p className="text-sm text-muted-foreground">Available test</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
            Neural Networks · Viva 01
          </h1>
        </header>
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-3xl bg-background border border-border p-8 shadow-soft space-y-6"
        >
          <div className="grid grid-cols-3 gap-4 text-center">
            <Stat label="Questions" value={`${pool.length}`} />
            <Stat label="Duration" value="15:00" />
            <Stat label="Type" value="MCQ" />
          </div>
          <div className="rounded-2xl bg-warning/10 text-warning-foreground p-4 text-sm leading-relaxed">
            <strong className="font-semibold">Heads up:</strong> The test runs in
            full-screen. Switching tabs, exiting full-screen, or losing focus will
            pause the test and notify your faculty.
          </div>
          <button
            onClick={start}
            className="w-full inline-flex items-center justify-center gap-2 text-sm font-medium px-4 py-3 rounded-xl bg-foreground text-primary-foreground hover:opacity-90"
          >
            Start test in full-screen →
          </button>
        </motion.div>
      </div>
    );
  }

  // SUBMITTED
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
            {Math.round(score)}%
          </div>
          <div className="mt-2 text-sm text-muted-foreground">
            {pool.reduce(
              (acc, q) => (answers[q.id] === q.correct ? acc + 1 : acc),
              0
            )}{" "}
            of {pool.length} correct
          </div>
        </div>
      </div>
    );
  }

  // ACTIVE
  const q = pool[idx];

  return (
    <div className="max-w-3xl mx-auto py-4 relative">
      {/* Top bar */}
      <div className="flex items-center justify-between mb-6">
        <div className="text-sm text-muted-foreground">
          Question{" "}
          <span className="font-medium text-foreground">{idx + 1}</span> of{" "}
          {pool.length}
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
          animate={{ width: `${((idx + 1) / pool.length) * 100}%` }}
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
          <h2 className="font-display text-2xl font-semibold tracking-tight leading-snug">
            {q.text}
          </h2>
          <div className="mt-6 space-y-2">
            {q.options.map((o, i) => {
              const selected = answers[q.id] === i;
              return (
                <button
                  key={i}
                  onClick={() => select(q.id, i)}
                  className={`w-full text-left px-4 py-4 rounded-2xl border flex items-center gap-3 transition-all ${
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

          <div className="mt-8 flex items-center justify-between">
            <button
              onClick={prev}
              disabled={idx === 0}
              className="text-sm font-medium px-4 py-2.5 rounded-xl text-muted-foreground hover:text-foreground hover:bg-secondary disabled:opacity-40 disabled:hover:bg-transparent"
            >
              ← Previous
            </button>
            <button
              onClick={next}
              className="inline-flex items-center gap-2 text-sm font-medium px-5 py-2.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90"
            >
              {idx === pool.length - 1 ? "Submit test" : "Next →"}
            </button>
          </div>
        </motion.div>
      </AnimatePresence>

      {/* Pause overlay */}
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
                A violation was detected. The timer continues to run. Your
                faculty has been notified — please wait for resume approval.
              </p>
              <button
                onClick={() => setPaused(false)}
                className="mt-6 w-full inline-flex items-center justify-center text-sm font-medium px-4 py-3 rounded-xl bg-foreground text-primary-foreground hover:opacity-90"
              >
                Simulate resume approval
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 font-display text-2xl font-semibold tracking-tight">
        {value}
      </div>
    </div>
  );
}
