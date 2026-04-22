import { createFileRoute } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useState } from "react";

export const Route = createFileRoute("/faculty/generate")({
  component: GeneratePage,
});

type Difficulty = "Easy" | "Medium" | "Hard";
type QType = "MCQ" | "Descriptive";

interface Question {
  id: string;
  topic: string;
  difficulty: Difficulty;
  text: string;
  answer: string;
  options?: string[];
  selected: boolean;
}

const sampleQuestions: Question[] = [
  {
    id: "q1",
    topic: "Neural Networks",
    difficulty: "Easy",
    text: "What is the role of an activation function in a neural network?",
    answer: "It introduces non-linearity, enabling the network to learn complex mappings.",
    options: [
      "Introduce non-linearity",
      "Reduce dataset size",
      "Initialize weights",
      "Print outputs",
    ],
    selected: true,
  },
  {
    id: "q2",
    topic: "Backpropagation",
    difficulty: "Medium",
    text: "Backpropagation primarily computes which of the following?",
    answer: "Gradients of the loss with respect to weights.",
    options: [
      "Forward predictions",
      "Gradients of loss w.r.t. weights",
      "Loss value only",
      "Final accuracy",
    ],
    selected: true,
  },
  {
    id: "q3",
    topic: "Optimization",
    difficulty: "Hard",
    text: "Why does Adam often outperform vanilla SGD on sparse gradients?",
    answer:
      "Adam adapts per-parameter learning rates using first and second moment estimates.",
    options: [
      "It uses larger batch sizes",
      "Adaptive per-parameter learning rates",
      "It removes momentum",
      "It uses fixed learning rate",
    ],
    selected: false,
  },
  {
    id: "q4",
    topic: "Regularization",
    difficulty: "Medium",
    text: "Dropout helps prevent overfitting by…",
    answer:
      "Randomly disabling units during training to prevent co-adaptation.",
    options: [
      "Adding more layers",
      "Random unit deactivation",
      "Increasing learning rate",
      "Pruning the dataset",
    ],
    selected: true,
  },
];

export function GeneratePage() {
  const [step, setStep] = useState<"upload" | "configure" | "review">("upload");
  const [fileName, setFileName] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>("Medium");
  const [qType, setQType] = useState<QType>("MCQ");
  const [topic, setTopic] = useState("");
  const [generating, setGenerating] = useState(false);
  const [questions, setQuestions] = useState<Question[]>([]);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      setFileName(f.name);
      setStep("configure");
    }
  };

  const generate = () => {
    setGenerating(true);
    setTimeout(() => {
      setQuestions(sampleQuestions);
      setGenerating(false);
      setStep("review");
    }, 1600);
  };

  const toggle = (id: string) =>
    setQuestions((qs) =>
      qs.map((q) => (q.id === id ? { ...q, selected: !q.selected } : q))
    );

  return (
    <div className="space-y-8">
      <header>
        <p className="text-sm text-muted-foreground">AI question studio</p>
        <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
          Generate questions
        </h1>
      </header>

      {/* Stepper */}
      <div className="flex items-center gap-2 text-xs">
        {(["upload", "configure", "review"] as const).map((s, i) => {
          const idx = ["upload", "configure", "review"].indexOf(step);
          const active = i === idx;
          const done = i < idx;
          return (
            <div key={s} className="flex items-center gap-2">
              <div
                className={`h-6 w-6 rounded-full flex items-center justify-center text-[10px] font-semibold ${
                  done
                    ? "bg-success text-success-foreground"
                    : active
                      ? "bg-foreground text-primary-foreground"
                      : "bg-secondary text-muted-foreground"
                }`}
              >
                {done ? "✓" : i + 1}
              </div>
              <span
                className={`font-medium capitalize ${active ? "text-foreground" : "text-muted-foreground"}`}
              >
                {s}
              </span>
              {i < 2 && <span className="w-8 h-px bg-border ml-1" />}
            </div>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        {step === "upload" && (
          <motion.div
            key="upload"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="rounded-3xl bg-background border border-border p-10"
          >
            <label className="block border-2 border-dashed border-border rounded-2xl p-12 text-center cursor-pointer hover:border-primary/40 hover:bg-accent/40 transition-colors">
              <input
                type="file"
                className="hidden"
                accept=".pdf,.ppt,.pptx"
                onChange={onFile}
              />
              <div className="mx-auto h-14 w-14 rounded-2xl bg-accent text-accent-foreground flex items-center justify-center mb-4">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M12 3v12m0-12l-4 4m4-4l4 4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
              <h3 className="font-display font-semibold text-lg">
                Upload your study material
              </h3>
              <p className="text-sm text-muted-foreground mt-1">
                PDF or PPT · up to 50MB
              </p>
            </label>
          </motion.div>
        )}

        {step === "configure" && (
          <motion.div
            key="configure"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="rounded-3xl bg-background border border-border p-8 space-y-6"
          >
            <div className="flex items-center gap-3 text-sm">
              <div className="h-10 w-10 rounded-xl bg-accent flex items-center justify-center">
                📄
              </div>
              <div>
                <div className="font-medium">{fileName}</div>
                <div className="text-xs text-muted-foreground">Ready to process</div>
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-medium mb-2">Topic focus</label>
                <input
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g. Neural networks, backprop"
                  className="w-full px-4 py-3 rounded-xl bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Question type</label>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-secondary">
                  {(["MCQ", "Descriptive"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setQType(t)}
                      className={`relative text-sm font-medium py-2 rounded-lg transition-colors ${
                        qType === t ? "text-foreground" : "text-muted-foreground"
                      }`}
                    >
                      {qType === t && (
                        <motion.span
                          layoutId="qtype"
                          className="absolute inset-0 bg-background rounded-lg shadow-soft"
                        />
                      )}
                      <span className="relative">{t}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="md:col-span-2">
                <label className="block text-sm font-medium mb-2">Difficulty</label>
                <div className="grid grid-cols-3 gap-2">
                  {(["Easy", "Medium", "Hard"] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDifficulty(d)}
                      className={`px-4 py-3 rounded-xl border text-sm font-medium transition-all ${
                        difficulty === d
                          ? "border-foreground bg-foreground text-primary-foreground"
                          : "border-border hover:border-foreground/30"
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={generate}
                disabled={generating}
                className="inline-flex items-center gap-2 text-sm font-medium px-5 py-3 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-60"
              >
                {generating ? (
                  <>
                    <span className="inline-block h-4 w-4 rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground animate-spin" />
                    Generating 50 questions…
                  </>
                ) : (
                  <>Generate with AI →</>
                )}
              </button>
            </div>
          </motion.div>
        )}

        {step === "review" && (
          <motion.div
            key="review"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="space-y-4"
          >
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">
                  {questions.filter((q) => q.selected).length}
                </span>{" "}
                of {questions.length} selected for the test pool
              </p>
              <button className="text-sm font-medium px-4 py-2 rounded-xl bg-foreground text-primary-foreground hover:opacity-90">
                Publish test →
              </button>
            </div>

            <div className="space-y-3">
              {questions.map((q, i) => (
                <motion.div
                  key={q.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.04 }}
                  className={`rounded-2xl border p-5 transition-all ${
                    q.selected
                      ? "border-foreground/20 bg-background shadow-soft"
                      : "border-border bg-surface"
                  }`}
                >
                  <div className="flex items-start gap-4">
                    <button
                      onClick={() => toggle(q.id)}
                      className={`mt-1 h-5 w-5 rounded-md border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
                        q.selected
                          ? "bg-foreground border-foreground text-primary-foreground"
                          : "border-border"
                      }`}
                    >
                      {q.selected && (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
                          <path
                            d="M5 12l5 5L20 7"
                            stroke="currentColor"
                            strokeWidth="3"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      )}
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-2 flex-wrap">
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-accent text-accent-foreground">
                          {q.topic}
                        </span>
                        <span
                          className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                            q.difficulty === "Easy"
                              ? "bg-success/15 text-success"
                              : q.difficulty === "Medium"
                                ? "bg-warning/20 text-warning-foreground"
                                : "bg-destructive/15 text-destructive"
                          }`}
                        >
                          {q.difficulty}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-foreground">
                        {q.text}
                      </p>
                      {q.options && (
                        <ul className="mt-3 grid sm:grid-cols-2 gap-1.5">
                          {q.options.map((o, idx) => (
                            <li
                              key={idx}
                              className="text-xs text-muted-foreground flex items-center gap-2"
                            >
                              <span className="h-5 w-5 rounded-md bg-secondary flex items-center justify-center font-mono text-[10px]">
                                {String.fromCharCode(65 + idx)}
                              </span>
                              {o}
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="mt-3 text-xs text-success-foreground bg-success/10 rounded-lg px-3 py-2">
                        <span className="font-semibold text-success">Model answer:</span>{" "}
                        <span className="text-foreground/80">{q.answer}</span>
                      </p>
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
