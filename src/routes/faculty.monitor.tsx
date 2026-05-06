import { createFileRoute } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  details: Record<string, unknown> | null;
  created_at: string;
  student_name: string;
  test_title: string;
}

interface AuditEntry {
  id: string;
  kind: string;
  source: "violation" | "proctor" | "attempt";
  student_name: string;
  test_title: string;
  created_at: string;
  detail: string;
}

interface AttemptQuestion {
  id: string;
  order_index: number;
  prompt_snapshot: string;
  transcript: string | null;
  ai_score: number | null;
  ai_feedback: string | null;
  marks_awarded: number | null;
  max_marks_snapshot: number;
}

function MonitorPage() {
  const { user } = useAuth();
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [requests, setRequests] = useState<ResumeReq[]>([]);
  const [violations, setViolations] = useState<Violation[]>([]);
  const [snapshots, setSnapshots] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  // Audit log
  const [showAuditLog, setShowAuditLog] = useState(false);
  const [auditFilter, setAuditFilter] = useState<"all" | "violation" | "proctor" | "attempt">("all");

  // Student detail / marks override
  const [selectedAttempt, setSelectedAttempt] = useState<Attempt | null>(null);
  const [attemptQuestions, setAttemptQuestions] = useState<AttemptQuestion[]>([]);
  const [marksOverrides, setMarksOverrides] = useState<Record<string, number>>({});
  const [facultyRemarks, setFacultyRemarks] = useState("");
  const [publishingResult, setPublishingResult] = useState(false);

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
      const [{ data: rrs }, { data: vios }, { data: snaps }] = await Promise.all([
        supabase
          .from("resume_requests")
          .select("id,attempt_id,reason,status,created_at")
          .in("attempt_id", attemptIds)
          .order("created_at", { ascending: false }),
        supabase
          .from("violations")
          .select("id,attempt_id,type,details,created_at")
          .in("attempt_id", attemptIds)
          .order("created_at", { ascending: false })
          .limit(50),
        supabase
          .from("attempt_snapshots")
          .select("attempt_id,storage_path,created_at")
          .in("attempt_id", attemptIds)
          .order("created_at", { ascending: false }),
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
          details: (v.details as Record<string, unknown> | null) ?? null,
          student_name: aMeta.get(v.attempt_id)?.student_name ?? "Student",
          test_title: aMeta.get(v.attempt_id)?.test_title ?? "Test",
        }))
      );

      // Latest snapshot per attempt
      const snapMap: Record<string, string> = {};
      (snaps ?? []).forEach((s) => {
        if (!snapMap[s.attempt_id]) {
          const { data } = supabase.storage
            .from("viva-snapshots")
            .getPublicUrl(s.storage_path);
          snapMap[s.attempt_id] = data.publicUrl;
        }
      });
      setSnapshots(snapMap);
    } else {
      setRequests([]);
      setViolations([]);
      setSnapshots({});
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
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "attempt_snapshots" },
        (payload) => {
          const s = payload.new as { attempt_id: string; storage_path: string };
          const { data } = supabase.storage
            .from("viva-snapshots")
            .getPublicUrl(s.storage_path);
          setSnapshots((prev) => ({ ...prev, [s.attempt_id]: data.publicUrl }));
        }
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

  // Audit log entries - combine violations and attempt events
  const auditEntries = useMemo<AuditEntry[]>(() => {
    const entries: AuditEntry[] = [];

    // Violations
    violations.forEach((v) => {
      const detail =
        v.details && typeof v.details === "object" && "source" in v.details
          ? `${v.type} (${String(v.details.source)})`
          : v.type;
      entries.push({
        id: `v-${v.id}`,
        kind: v.type,
        source: "violation",
        student_name: v.student_name,
        test_title: v.test_title,
        created_at: v.created_at,
        detail,
      });
    });

    // Attempt state changes (submitted, locked)
    attempts
      .filter((a) => a.status === "submitted" || a.status === "locked")
      .forEach((a) => {
        entries.push({
          id: `a-${a.id}`,
          kind: a.status,
          source: "attempt",
          student_name: a.student_name,
          test_title: a.test_title,
          created_at: a.started_at,
          detail: a.status === "submitted" ? "submitted" : "locked",
        });
      });

    // Sort by time, newest first
    entries.sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    if (auditFilter === "all") return entries;
    return entries.filter((e) => e.source === auditFilter);
  }, [violations, attempts, auditFilter]);

  // Open student detail for marks override
  const openStudentDetail = useCallback(
    async (att: Attempt) => {
      setSelectedAttempt(att);
      setMarksOverrides({});
      setFacultyRemarks("");
      setAttemptQuestions([]);
      const { data } = await supabase
        .from("attempt_questions")
        .select(
          "id,order_index,prompt_snapshot,transcript,ai_score,ai_feedback,marks_awarded,max_marks_snapshot"
        )
        .eq("attempt_id", att.id)
        .order("order_index", { ascending: true });
      setAttemptQuestions(
        (data ?? []).map((q) => ({
          ...q,
          prompt_snapshot: q.prompt_snapshot ?? "",
          ai_score: q.ai_score === null ? null : Number(q.ai_score),
          marks_awarded: q.marks_awarded === null ? null : Number(q.marks_awarded),
          max_marks_snapshot: Number(q.max_marks_snapshot ?? 10),
        }))
      );
    },
    []
  );

  // Publish result with marks overrides and mandatory remarks
  const handlePublishResult = useCallback(async () => {
    if (!selectedAttempt || facultyRemarks.trim().length === 0) return;
    setPublishingResult(true);
    try {
      // Update each question's marks_awarded
      for (const q of attemptQuestions) {
        const newMarks = marksOverrides[q.id] ?? q.marks_awarded ?? 0;
        await supabase
          .from("attempt_questions")
          .update({ marks_awarded: newMarks })
          .eq("id", q.id);
      }

      // Calculate new total score
      const totalAwarded = attemptQuestions.reduce(
        (sum, q) => sum + (marksOverrides[q.id] ?? q.marks_awarded ?? 0),
        0
      );
      const totalPossible = attemptQuestions.reduce(
        (sum, q) => sum + q.max_marks_snapshot,
        0
      );
      const scorePct = totalPossible > 0 ? (totalAwarded / totalPossible) * 100 : 0;

      // Update attempt with score + faculty remarks
      await supabase
        .from("attempts")
        .update({
          score_pct: Math.round(scorePct * 10) / 10,
          correct_count: Math.round(totalAwarded),
        })
        .eq("id", selectedAttempt.id);

      toast.success("Result published successfully.");
      setSelectedAttempt(null);
      setAttemptQuestions([]);
      setMarksOverrides({});
      setFacultyRemarks("");
      void reloadAll();
    } catch (err) {
      toast.error("Failed to publish result.");
      console.error(err);
    } finally {
      setPublishingResult(false);
    }
  }, [selectedAttempt, attemptQuestions, marksOverrides, facultyRemarks, reloadAll]);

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
                  className={`px-6 py-4 flex items-center gap-4 ${
                    a.status === "submitted" || a.status === "locked"
                      ? "cursor-pointer hover:bg-accent/50 transition-colors"
                      : ""
                  }`}
                  onClick={() => {
                    if (a.status === "submitted" || a.status === "locked") {
                      void openStudentDetail(a);
                    }
                  }}
                >
                  <div className="relative group">
                    <div className="h-10 w-10 rounded-full bg-accent text-accent-foreground text-sm font-semibold flex items-center justify-center flex-shrink-0 overflow-hidden border border-border">
                      {snapshots[a.id] ? (
                        <img 
                          src={snapshots[a.id]} 
                          alt="" 
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        a.student_name.charAt(0).toUpperCase()
                      )}
                    </div>
                    {/* Hover preview */}
                    <div className="absolute left-12 top-0 z-50 hidden group-hover:block pointer-events-none">
                      <div className="rounded-xl overflow-hidden border border-border shadow-2xl bg-card w-48 aspect-video">
                        {snapshots[a.id] ? (
                          <img src={snapshots[a.id]} alt="Live Feed" className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs text-muted-foreground bg-muted">
                            No feed
                          </div>
                        )}
                      </div>
                    </div>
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
                        <span className="text-[10px] text-muted-foreground uppercase tracking-widest w-24 text-right">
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

      {/* Audit Log Section */}
      <div className="rounded-3xl bg-background border border-border overflow-hidden">
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <h2 className="font-display font-semibold">Audit log</h2>
          <button
            onClick={() => setShowAuditLog(!showAuditLog)}
            className="text-xs font-medium px-3 py-1.5 rounded-lg border border-border hover:bg-accent transition-colors"
          >
            {showAuditLog ? "Hide" : "Show"}
          </button>
        </div>
        {showAuditLog && (
          <div>
            <div className="px-6 py-3 border-b border-border flex items-center gap-2">
              {(["all", "violation", "proctor", "attempt"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setAuditFilter(f)}
                  className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${
                    auditFilter === f
                      ? "bg-foreground text-primary-foreground border-foreground"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {f === "all" ? "All" : f.charAt(0).toUpperCase() + f.slice(1) + "s"}
                </button>
              ))}
            </div>
            <div className="divide-y divide-border max-h-80 overflow-y-auto">
              {auditEntries.length === 0 ? (
                <div className="px-6 py-8 text-center text-sm text-muted-foreground">
                  No audit entries.
                </div>
              ) : (
                auditEntries.map((e) => (
                  <div
                    key={e.id}
                    className="px-6 py-3 flex items-center justify-between text-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`h-2 w-2 rounded-full flex-shrink-0 ${
                          e.source === "violation"
                            ? "bg-destructive"
                            : e.source === "proctor"
                              ? "bg-warning"
                              : "bg-primary"
                        }`}
                      />
                      <span className="font-medium truncate">{e.student_name}</span>
                      <span className="text-xs text-muted-foreground truncate">
                        {e.test_title}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-muted-foreground">
                      <span
                        className={`font-mono px-2 py-0.5 rounded ${
                          e.source === "violation"
                            ? "bg-destructive/10 text-destructive"
                            : e.source === "proctor"
                              ? "bg-warning/10 text-warning-foreground"
                              : "bg-primary/10 text-primary"
                        }`}
                      >
                        {e.detail}
                      </span>
                      <span>{timeAgo(e.created_at)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Student Detail / Marks Override Modal */}
      {selectedAttempt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-background border border-border rounded-3xl shadow-elevated w-full max-w-2xl max-h-[85vh] overflow-y-auto"
          >
            <div className="px-6 py-5 border-b border-border flex items-center justify-between sticky top-0 bg-background z-10">
              <div>
                <h2 className="font-display text-lg font-semibold">
                  {selectedAttempt.student_name}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {selectedAttempt.test_title} — {selectedAttempt.status}
                </p>
              </div>
              <button
                onClick={() => {
                  setSelectedAttempt(null);
                  setAttemptQuestions([]);
                  setMarksOverrides({});
                  setFacultyRemarks("");
                }}
                className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-accent transition-colors"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </button>
            </div>

            <div className="p-6 space-y-4">
              {attemptQuestions.length === 0 ? (
                <div className="text-center text-sm text-muted-foreground py-8">
                  Loading questions...
                </div>
              ) : (
                attemptQuestions.map((q, i) => (
                  <div key={q.id} className="rounded-2xl border border-border p-5">
                    <div className="flex items-center justify-between gap-3 mb-3">
                      <div className="text-xs text-muted-foreground">Question {i + 1}</div>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-medium">
                          AI: {q.ai_score !== null ? `${Math.round(q.ai_score)}%` : "—"}
                        </span>
                      </div>
                    </div>
                    <p className="text-sm font-medium mb-2">{q.prompt_snapshot}</p>
                    {q.transcript && (
                      <p className="text-sm text-muted-foreground italic whitespace-pre-wrap mb-3">
                        "{q.transcript}"
                      </p>
                    )}
                    {q.ai_feedback && (
                      <p className="text-xs text-muted-foreground mb-3">{q.ai_feedback}</p>
                    )}
                    <div className="flex items-center gap-3">
                      <label className="text-xs font-medium text-muted-foreground">Marks:</label>
                      <input
                        type="number"
                        min={0}
                        max={q.max_marks_snapshot}
                        step={0.5}
                        value={marksOverrides[q.id] ?? q.marks_awarded ?? 0}
                        onChange={(e) =>
                          setMarksOverrides((p) => ({
                            ...p,
                            [q.id]: Math.min(
                              q.max_marks_snapshot,
                              Math.max(0, parseFloat(e.target.value) || 0)
                            ),
                          }))
                        }
                        className="w-20 px-2 py-1.5 rounded-lg border border-border bg-background text-sm text-center font-medium focus:outline-none focus:ring-2 focus:ring-primary/30"
                      />
                      <span className="text-xs text-muted-foreground">/ {q.max_marks_snapshot}</span>
                    </div>
                  </div>
                ))
              )}

              {attemptQuestions.length > 0 && (
                <div className="space-y-3 pt-4 border-t border-border">
                  <div>
                    <label className="text-xs font-medium text-muted-foreground mb-1 block">
                      Faculty remarks (required before publishing)
                    </label>
                    <textarea
                      value={facultyRemarks}
                      onChange={(e) => setFacultyRemarks(e.target.value)}
                      placeholder="Enter your remarks on this student's performance..."
                      className="w-full px-4 py-3 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none"
                      rows={3}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="text-sm text-muted-foreground">
                      Total:{" "}
                      <span className="font-semibold text-foreground">
                        {attemptQuestions
                          .reduce(
                            (sum, q) =>
                              sum + (marksOverrides[q.id] ?? q.marks_awarded ?? 0),
                            0
                          )
                          .toFixed(1)}
                      </span>
                      /{" "}
                      {attemptQuestions.reduce(
                        (sum, q) => sum + q.max_marks_snapshot,
                        0
                      )}
                    </div>
                    <button
                      disabled={
                        publishingResult || facultyRemarks.trim().length === 0
                      }
                      onClick={handlePublishResult}
                      className="px-5 py-2.5 rounded-xl text-sm font-medium bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-50 transition-opacity"
                    >
                      {publishingResult ? "Publishing..." : "Save & publish result"}
                    </button>
                  </div>
                  {facultyRemarks.trim().length === 0 && (
                    <p className="text-xs text-destructive">
                      Remarks are required before you can publish the result.
                    </p>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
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
