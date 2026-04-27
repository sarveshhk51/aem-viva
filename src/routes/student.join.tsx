import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, displayName } from "@/lib/auth";

export const Route = createFileRoute("/student/join")({
  component: JoinPage,
});

const CODE_LEN = 6;

interface JoinedClassroom {
  enrollment_id: string;
  classroom_id: string;
  name: string;
  code: string;
  joined_at: string;
}

function JoinPage() {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const [digits, setDigits] = useState<string[]>(Array(CODE_LEN).fill(""));
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [classes, setClasses] = useState<JoinedClassroom[]>([]);
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  // Load my classrooms
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const { data: enr } = await supabase
        .from("enrollments")
        .select("id,classroom_id,joined_at")
        .eq("student_id", user.id)
        .order("joined_at", { ascending: false });
      if (!enr || enr.length === 0) {
        if (!cancelled) setClasses([]);
        return;
      }
      const ids = enr.map((e) => e.classroom_id);
      const { data: cls } = await supabase
        .from("classrooms")
        .select("id,name,code")
        .in("id", ids);
      const map = new Map<string, { name: string; code: string }>();
      (cls ?? []).forEach((c) => map.set(c.id, c));
      if (cancelled) return;
      setClasses(
        enr
          .filter((e) => map.has(e.classroom_id))
          .map((e) => ({
            enrollment_id: e.id,
            classroom_id: e.classroom_id,
            joined_at: e.joined_at,
            name: map.get(e.classroom_id)!.name,
            code: map.get(e.classroom_id)!.code,
          }))
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [user, joining]);

  const onChange = (i: number, v: string) => {
    const ch = v
      .replace(/[^a-zA-Z0-9]/g, "")
      .slice(-1)
      .toUpperCase();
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

  const join = async () => {
    const code = digits.join("");
    if (code.length !== CODE_LEN) {
      setError("Please enter the full 6-character code.");
      return;
    }
    setJoining(true);
    const { error: rpcErr } = await supabase.rpc("join_classroom_by_code", {
      _code: code,
    });
    if (rpcErr) {
      setError(rpcErr.message);
      setJoining(false);
      return;
    }
    toast.success("Joined classroom.");
    setDigits(Array(CODE_LEN).fill(""));
    setJoining(false);
    navigate({ to: "/student/tests" });
  };

  const studentName = displayName(profile, user?.email).split(" ")[0];

  return (
    <div className="max-w-xl mx-auto py-8">
      <header className="text-center mb-10">
        <p className="text-sm text-muted-foreground">Welcome back, {studentName}</p>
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
        transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}
        className="rounded-3xl glass-strong border border-border/60 p-8 shadow-soft card-lift"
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

      {classes.length > 0 && (
        <div className="mt-10">
          <h2 className="font-display font-semibold mb-3 px-1">Your classrooms</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {classes.map((c, idx) => (
              <motion.div
                key={c.enrollment_id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.05 * idx, duration: 0.3 }}
                className="rounded-2xl glass border border-border/60 p-4 card-lift cursor-default"
              >
                <div className="flex items-center justify-between">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{c.name}</div>
                    <div className="text-xs text-muted-foreground font-mono mt-0.5">
                      {c.code}
                    </div>
                  </div>
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground shrink-0 ml-3">
                    {timeAgo(c.joined_at)}
                  </span>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}
