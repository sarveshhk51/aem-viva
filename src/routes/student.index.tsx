import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useRef, useState } from "react";

export const Route = createFileRoute("/student/")({
  component: JoinPage,
});

const CODE_LEN = 6;

function JoinPage() {
  const navigate = useNavigate();
  const [digits, setDigits] = useState<string[]>(Array(CODE_LEN).fill(""));
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  const onChange = (i: number, v: string) => {
    const ch = v.replace(/[^a-zA-Z0-9]/g, "").slice(-1).toUpperCase();
    const next = [...digits];
    next[i] = ch;
    setDigits(next);
    setError(null);
    if (ch && i < CODE_LEN - 1) refs.current[i + 1]?.focus();
  };

  const onKey = (i: number, e: React.KeyboardEvent) => {
    if (e.key === "Backspace" && !digits[i] && i > 0) {
      refs.current[i - 1]?.focus();
    }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const text = e.clipboardData
      .getData("text")
      .replace(/[^a-zA-Z0-9]/g, "")
      .toUpperCase()
      .slice(0, CODE_LEN);
    if (!text) return;
    e.preventDefault();
    const next = Array(CODE_LEN).fill("");
    text.split("").forEach((c, idx) => (next[idx] = c));
    setDigits(next);
    refs.current[Math.min(text.length, CODE_LEN - 1)]?.focus();
  };

  const join = () => {
    const code = digits.join("");
    if (code.length !== CODE_LEN) {
      setError("Please enter the full 6-character code.");
      return;
    }
    setJoining(true);
    setTimeout(() => {
      setJoining(false);
      navigate({ to: "/student/tests" });
    }, 700);
  };

  return (
    <div className="max-w-xl mx-auto py-8">
      <header className="text-center mb-10">
        <p className="text-sm text-muted-foreground">Welcome back, Ada</p>
        <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight mt-1">
          Join a classroom
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Enter the 6-character code shared by your faculty.
        </p>
      </header>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="rounded-3xl bg-background border border-border p-8 shadow-soft"
      >
        <div className="flex justify-center gap-2 sm:gap-3" onPaste={onPaste}>
          {digits.map((d, i) => (
            <input
              key={i}
              ref={(el) => {
                refs.current[i] = el;
              }}
              value={d}
              onChange={(e) => onChange(i, e.target.value)}
              onKeyDown={(e) => onKey(i, e)}
              maxLength={1}
              inputMode="text"
              autoComplete="off"
              className="h-14 w-11 sm:h-16 sm:w-14 rounded-xl bg-surface border border-border text-center font-display text-2xl font-semibold focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10 transition-all"
            />
          ))}
        </div>

        <AnimatePresence>
          {error && (
            <motion.p
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="mt-4 text-center text-xs text-destructive font-medium"
            >
              {error}
            </motion.p>
          )}
        </AnimatePresence>

        <button
          onClick={join}
          disabled={joining}
          className="mt-6 w-full inline-flex items-center justify-center gap-2 text-sm font-medium px-4 py-3 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-60"
        >
          {joining ? (
            <span className="inline-block h-4 w-4 rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground animate-spin" />
          ) : (
            <>Join classroom →</>
          )}
        </button>
      </motion.div>

      <p className="mt-6 text-center text-xs text-muted-foreground">
        Try <span className="font-mono text-foreground">VIT7K2</span> for a demo.
      </p>
    </div>
  );
}
