import { createFileRoute } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, displayName, type Profile } from "@/lib/auth";

export const Route = createFileRoute("/faculty/monitor")({
  component: MonitorPage,
});

interface Attempt {
  id: string;
  test_id: string;
  student_id: string;
  status: "in_progress" | "paused" | "submitted" | "locked";
  started_at: string;
  ends_at: string;
  total_questions: number;
  correct_count: number | null;
  score_pct: number | null;
  // joined
  student_name: string;
  test_title: string;
}

interface ResumeReq {
  id: string;
  attempt_id: string;
  reason: string | null;
  status: "pending" | "approved" | "denied";
  created_at: string;
  student_name: string;
  test_title: string;
}

interface Violation {
  id: string;
  attempt_id: string;
  type: string;
  created_at: string;
  student_name: string;
  test_title: string;
}

function MonitorPage() {
  const { user } = useAuth();
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [requests, setRequests] = useState<ResumeReq[]>([]);
  const [violations, setViolations] = useState<Violation[]>([]);
  const [loading, setLoading] = useState(true);

  const reloadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    // Get classrooms → tests → attempts → enrich
    const { data: cls } = await supabase
      .from("classrooms")
      .select("id")
      .eq("faculty_id", user.id);
    const classIds = (cls ?? []).map((c) => c.id);
    if (classIds.length === 0) {
      setAttempts([]);
      setRequests([]);
      setViolations([]);
      setLoading(false);
      return;
    }
    const { data: tests } = await supabase
      .from("tests")
      .select("id,title,classroom_id")
      .in("classroom_id", classIds);
    const testMap = new Map<string, string>();
    (tests ?? []).forEach((t) => testMap.set(t.id, t.title));
    const testIds = (tests ?? []).map((t) => t.id);
    if (testIds.length === 0) {
      setAttempts([]);
      setRequests([]);
      setViolations([]);
      setLoading(false);
      return;
    }

    const { data: atts } = await supabase
      .from("attempts")
      .select(
        "id,test_id,student_id,status,started_at,ends_at,total_questions,correct_count,score_pct"
      )
      .in("test_id", testIds)
      .order("started_at", { ascending: false });

    const studentIds = Array.from(
      new Set((atts ?? []).map((a) => a.student_id))
    );
    const profMap = new Map<string, Profile>();
    if (studentIds.length > 0) {
      const { data: profs } = await supabase
        .from("profiles")
        .select("id,email,full_name,avatar_url")
        .in("id", studentIds);
      (profs ?? []).forEach((p) => profMap.set(p.id, p as Profile));
    }

    const enrichedAttempts: Attempt[] = (atts ?? []).map((a) => ({
      ...a,
      status: a.status as Attempt["status"],
      student_name: displayName(profMap.get(a.student_id) ?? null),
      test_title: testMap.get(a.test_id) ?? "Test",
    }));
    setAttempts(enrichedAttempts);

    const attemptIds = enrichedAttempts.map((a) => a.id);
    const aMeta = new Map(
      enrichedAttempts.map((a) => [
        a.id,
        { student_name: a.student_name, test_title: a.test_title },
      ])
    );

    if (attemptIds.length > 0) {
      const [{ data: rrs }, { data: vios }] = await Promise.all([
        supabase
          .from("resume_requests")
          .select("id,attempt_id,reason,status,created_at")
          .in("attempt_id", attemptIds)
          .order("created_at", { ascending: false }),
        supabase
          .from("violations")
          .select("id,attempt_id,type,created_at")
          .in("attempt_id", attemptIds)
          .order("created_at", { ascending: false })
          .limit(50),
      ]);
      setRequests(
        (rrs ?? []).map((r) => ({
          ...r,
          status: r.status as ResumeReq["status"],
          student_name: aMeta.get(r.attempt_id)?.student_name ?? "Student",
          test_title: aMeta.get(r.attempt_id)?.test_title ?? "Test",
        }))
      );
      setViolations(
        (vios ?? []).map((v) => ({
          ...v,
          student_name: aMeta.get(v.attempt_id)?.student_name ?? "Student",
          test_title: aMeta.get(v.attempt_id)?.test_title ?? "Test",
        }))
      );
    } else {
      setRequests([]);
      setViolations([]);
    }
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void reloadAll();
  }, [reloadAll]);

  // Realtime: refresh on attempt/violation/resume changes
  useEffect(() => {
    const channel = supabase
      .channel("faculty-monitor")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "attempts" },
        () => void reloadAll()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "violations" },
        () => void reloadAll()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "resume_requests" },
        () => void reloadAll()
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [reloadAll]);

  const review = async (id: string, approve: boolean) => {
    const { error } = await supabase.rpc("review_resume", {
      _request_id: id,
      _approve: approve,
    });
    if (error) {
      toast.error(error.message);
    } else {
      toast.success(approve ? "Resume approved." : "Resume denied — locked.");
      void reloadAll();
    }
  };

  const stats = useMemo(() => {
    const active = attempts.filter((a) => a.status === "in_progress").length;
    const paused = attempts.filter((a) => a.status === "paused").length;
    const submitted = attempts.filter((a) => a.status === "submitted").length;
    const pendingReq = requests.filter((r) => r.status === "pending").length;
    return { active, paused, submitted, pendingReq };
  }, [attempts, requests]);

  const statusStyles: Record<Attempt["status"], string> = {
    in_progress: "bg-success/15 text-success",
    paused: "bg-warning/20 text-warning-foreground",
    submitted: "bg-primary/15 text-primary",
    locked: "bg-destructive/15 text-destructive",
  };

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Live monitoring</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
            Tests in progress
          </h1>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="h-2 w-2 rounded-full bg-success animate-pulse" />
          <span className="text-muted-foreground">Real-time</span>
        </div>
      </header>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Active" value={String(stats.active)} color="text-success" />
        <Stat label="Paused" value={String(stats.paused)} color="text-warning-foreground" />
        <Stat label="Pending resumes" value={String(stats.pendingReq)} color="text-destructive" />
        <Stat label="Submitted" value={String(stats.submitted)} color="text-primary" />
      </div>

      {/* Pending resume requests */}
      <div className="rounded-3xl bg-background border border-border overflow-hidden">
        <div className="px-6 py-4 border-b border-border">
          <h2 className="font-display font-semibold">Resume requests</h2>
        </div>
        <AnimatePresence initial={false}>
          {requests.filter((r) => r.status === "pending").length === 0 ? (
            <div className="px-6 py-8 text-center text-sm text-muted-foreground">
              No pending requests.
            </div>
          ) : (
            <div className="divide-y divide-border">
              {requests
                .filter((r) => r.status === "pending")
                .map((r) => (
                  <motion.div
                    key={r.id}
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="px-6 py-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-medium">
                        {r.student_name}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {r.test_title} · {r.reason ?? "—"} · {timeAgo(r.created_at)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => review(r.id, false)}
                        className="text-xs font-medium px-3 py-1.5 rounded-lg text-destructive hover:bg-destructive/10"
                      >
                        Deny + lock
                      </button>
                      <button
                        onClick={() => review(r.id, true)}
                        className="text-xs font-medium px-3 py-1.5 rounded-lg bg-foreground text-primary-foreground hover:opacity-90"
                      >
                        Approve resume
                      </button>
                    </div>
                  </motion.div>
                ))}
            </div>
          )}
        </AnimatePresence>
      </div>

      {/* Attempts list */}
      <div className="rounded-3xl bg-background border border-border overflow-hidden">
        <div className="px-6 py-4 border-b border-border">
          <h2 className="font-display font-semibold">Students</h2>
        </div>
        {loading ? (
          <div className="px-6 py-8 text-center text-sm text-muted-foreground">
            Loading…
          </div>
        ) : attempts.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-muted-foreground">
            No attempts yet. Once students start a test, they appear here.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {attempts.map((a, i) => {
              const elapsed = Math.max(
                0,
                Math.min(
                  100,
                  ((Date.now() - new Date(a.started_at).getTime()) /
                    (new Date(a.ends_at).getTime() -
                      new Date(a.started_at).getTime())) *
                    100
                )
              );
              return (
                <motion.div
                  key={a.id}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: i * 0.03 }}
                  className="px-6 py-4 flex items-center gap-4"
                >
                  <div className="h-9 w-9 rounded-full bg-accent text-accent-foreground text-sm font-semibold flex items-center justify-center flex-shrink-0">
                    {a.student_name.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-3 mb-1.5">
                      <div className="text-sm font-medium truncate">
                        {a.student_name}{" "}
                        <span className="text-muted-foreground font-normal">
                          · {a.test_title}
                        </span>
                      </div>
                      <span
                        className={`text-xs font-medium px-2 py-0.5 rounded-full ${statusStyles[a.status]}`}
                      >
                        {a.status.replace("_", " ")}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="flex-1 h-1.5 rounded-full bg-secondary overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            a.status === "locked"
                              ? "bg-destructive"
                              : a.status === "paused"
                                ? "bg-warning"
                                : a.status === "submitted"
                                  ? "bg-primary"
                                  : "bg-foreground"
                          }`}
                          style={{
                            width: `${a.status === "submitted" ? 100 : elapsed}%`,
                          }}
                        />
                      </div>
                      <span className="text-xs text-muted-foreground w-32 text-right">
                        {a.status === "submitted"
                          ? `Score: ${a.score_pct ?? 0}%`
                          : a.status === "in_progress"
                            ? `${Math.max(0, Math.floor((new Date(a.ends_at).getTime() - Date.now()) / 1000 / 60))}m left`
                            : "—"}
                      </span>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>
        )}
      </div>

      {/* Violations stream */}
      <div className="rounded-3xl bg-background border border-border overflow-hidden">
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <h2 className="font-display font-semibold">Violations stream</h2>
          <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-destructive animate-pulse" />
            Live
          </span>
        </div>
        {violations.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-muted-foreground">
            No violations recorded.
          </div>
        ) : (
          <div className="divide-y divide-border max-h-96 overflow-y-auto">
            <AnimatePresence initial={false}>
              {violations.map((v) => (
                <motion.div
                  key={v.id}
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="px-6 py-3 flex items-center justify-between text-sm"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="h-2 w-2 rounded-full bg-destructive flex-shrink-0" />
                    <span className="font-medium truncate">{v.student_name}</span>
                    <span className="text-xs text-muted-foreground truncate">
                      {v.test_title}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="font-mono px-2 py-0.5 rounded bg-destructive/10 text-destructive">
                      {v.type}
                    </span>
                    <span>{timeAgo(v.created_at)}</span>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  color,
}: {
  label: string;
  value: string;
  color: string;
}) {
  return (
    <div className="rounded-2xl bg-background border border-border p-5 shadow-soft">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={`mt-2 font-display text-3xl font-semibold tracking-tight ${color}`}
      >
        {value}
      </div>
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
  return `${Math.floor(h / 24)}d ago`;
}
