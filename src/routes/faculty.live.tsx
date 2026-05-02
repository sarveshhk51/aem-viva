/**
 * Faculty live-view: snapshot-based feed using the same event schema we'd
 * use with LiveKit/SFU. Subscribes to attempt_snapshots + proctor_events
 * via realtime and renders the latest frame per active student.
 *
 * To upgrade to true WebRTC later, swap the snapshot signed-URL for a
 * <video> element bound to a LiveKit Room track — the event schema and
 * faculty UI stay identical.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, displayName, type Profile } from "@/lib/auth";

type QueueStatus = "waiting" | "approved" | "active" | "completed" | "rejected" | "expired" | "cancelled";

interface QueueRow {
  request_id: string;
  test_id: string;
  test_title: string;
  student_id: string;
  student_name: string;
  student_email: string;
  requested_at: string;
  reviewed_at: string | null;
  status: QueueStatus;
  attempt_id: string | null;
  attempt_status: string | null;
}

interface AuditRow {
  id: string;
  created_at: string;
  test_id: string;
  test_title: string;
  student_id: string;
  student_name: string;
  actor_id: string | null;
  actor_name: string;
  action: string;
  from_status: string | null;
  to_status: string | null;
}

export const Route = createFileRoute("/faculty/live")({
  head: () => ({ meta: [{ title: "Live View — VivaAI" }] }),
  component: LivePage,
});

interface ActiveCard {
  attempt_id: string;
  student_id: string;
  student_name: string;
  test_title: string;
  phone_strikes: number;
  multi_strikes: number;
  latest_snapshot_url: string | null;
  latest_event_at: string | null;
}

interface TimelineEvent {
  id: string;
  attempt_id: string;
  kind: "phone" | "multi_person" | "no_person" | "heartbeat" | "reconnect";
  confidence: number | null;
  person_count: number | null;
  phone_count: number | null;
  created_at: string;
  student_name: string;
}

interface PendingRequest {
  id: string;
  test_id: string;
  test_title: string;
  student_id: string;
  student_name: string;
  student_email: string;
  requested_at: string;
}

type FilterKind = "all" | "phone" | "multi_person";
type EmergencyAction = "pause" | "cancel";

function LivePage() {
  const { user } = useAuth();
  const [cards, setCards] = useState<ActiveCard[]>([]);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [queue, setQueue] = useState<QueueRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [clearingAudit, setClearingAudit] = useState(false);
  const [filter, setFilter] = useState<FilterKind>("all");
  const [selectedAttempt, setSelectedAttempt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!user) return;
    const { data: cls } = await supabase
      .from("classrooms")
      .select("id")
      .eq("faculty_id", user.id);
    const classIds = (cls ?? []).map((c) => c.id);
    if (classIds.length === 0) {
      setCards([]); setEvents([]); setLoading(false); return;
    }
    const { data: tests } = await supabase
      .from("tests").select("id,title").in("classroom_id", classIds);
    const titleMap = new Map((tests ?? []).map((t) => [t.id, t.title]));
    const testIds = (tests ?? []).map((t) => t.id);
    if (testIds.length === 0) { setCards([]); setEvents([]); setLoading(false); return; }

    const { data: atts } = await supabase
      .from("attempts")
      .select("id,test_id,student_id,phone_strikes,multi_person_strikes,status")
      .in("test_id", testIds)
      .in("status", ["in_progress", "paused"]);

    const studentIds = Array.from(new Set((atts ?? []).map((a) => a.student_id)));
    const profMap = new Map<string, Profile>();
    if (studentIds.length > 0) {
      const { data: profs } = await supabase
        .from("profiles").select("id,email,full_name,avatar_url").in("id", studentIds);
      (profs ?? []).forEach((p) => profMap.set(p.id, p as Profile));
    }
    const attemptIds = (atts ?? []).map((a) => a.id);

    // Latest snapshot per attempt
    const snapMap = new Map<string, { path: string; created_at: string }>();
    if (attemptIds.length > 0) {
      const { data: snaps } = await supabase
        .from("attempt_snapshots")
        .select("attempt_id,storage_path,created_at")
        .in("attempt_id", attemptIds)
        .order("created_at", { ascending: false })
        .limit(200);
      (snaps ?? []).forEach((s) => {
        if (!snapMap.has(s.attempt_id)) snapMap.set(s.attempt_id, { path: s.storage_path, created_at: s.created_at });
      });
    }

    // Sign URLs in parallel
    const cardList: ActiveCard[] = await Promise.all(
      (atts ?? []).map(async (a) => {
        const snap = snapMap.get(a.id);
        let url: string | null = null;
        if (snap) {
          const { data: signed } = await supabase.storage
            .from("viva-snapshots").createSignedUrl(snap.path, 60);
          url = signed?.signedUrl ?? null;
        }
        return {
          attempt_id: a.id,
          student_id: a.student_id,
          student_name: displayName(profMap.get(a.student_id) ?? null),
          test_title: titleMap.get(a.test_id) ?? "Test",
          phone_strikes: a.phone_strikes,
          multi_strikes: a.multi_person_strikes,
          latest_snapshot_url: url,
          latest_event_at: snap?.created_at ?? null,
        };
      }),
    );
    setCards(cardList);

    // Recent timeline events (skip heartbeats from default view; filter handles that)
    if (attemptIds.length > 0) {
      const { data: evs } = await supabase
        .from("proctor_events")
        .select("id,attempt_id,kind,confidence,person_count,phone_count,created_at")
        .in("attempt_id", attemptIds)
        .in("kind", ["phone", "multi_person", "no_person", "reconnect"])
        .order("created_at", { ascending: false })
        .limit(80);
      const nameMap = new Map(cardList.map((c) => [c.attempt_id, c.student_name]));
      setEvents(
        (evs ?? []).map((e) => ({
          ...e,
          kind: e.kind as TimelineEvent["kind"],
          student_name: nameMap.get(e.attempt_id) ?? "Student",
        })),
      );
    }

    // Pending start requests for this faculty's tests
    const { data: reqs } = await supabase
      .from("start_requests")
      .select("id,test_id,student_id,requested_at")
      .in("test_id", testIds)
      .eq("status", "pending")
      .order("requested_at", { ascending: true });
    const reqStudentIds = Array.from(new Set((reqs ?? []).map((r) => r.student_id)));
    const reqProfMap = new Map<string, Profile>();
    if (reqStudentIds.length > 0) {
      const { data: rp } = await supabase
        .from("profiles").select("id,email,full_name,avatar_url").in("id", reqStudentIds);
      (rp ?? []).forEach((p) => reqProfMap.set(p.id, p as Profile));
    }
    setPending((reqs ?? []).map((r) => ({
      id: r.id,
      test_id: r.test_id,
      test_title: titleMap.get(r.test_id) ?? "Test",
      student_id: r.student_id,
      student_name: displayName(reqProfMap.get(r.student_id) ?? null),
      student_email: reqProfMap.get(r.student_id)?.email ?? "",
      requested_at: r.requested_at,
    })));

    // ---- Full approval queue across recent statuses ----
    const { data: allReqs } = await supabase
      .from("start_requests")
      .select("id,test_id,student_id,requested_at,reviewed_at,status,attempt_id")
      .in("test_id", testIds)
      .order("requested_at", { ascending: false })
      .limit(200);

    const allStudentIds = Array.from(new Set((allReqs ?? []).map((r) => r.student_id)));
    const allProfMap = new Map<string, Profile>();
    if (allStudentIds.length > 0) {
      const { data: ap } = await supabase
        .from("profiles").select("id,email,full_name,avatar_url").in("id", allStudentIds);
      (ap ?? []).forEach((p) => allProfMap.set(p.id, p as Profile));
    }
    // Map attempt_id -> attempt status (we already have active ones; also pull submitted/locked for linked attempts)
    const linkedAttemptIds = (allReqs ?? []).map((r) => r.attempt_id).filter((x): x is string => !!x);
    const attemptStatusMap = new Map<string, string>();
    (atts ?? []).forEach((a) => attemptStatusMap.set(a.id, a.status));
    if (linkedAttemptIds.length > 0) {
      const missing = linkedAttemptIds.filter((id) => !attemptStatusMap.has(id));
      if (missing.length > 0) {
        const { data: extraAtts } = await supabase
          .from("attempts").select("id,status").in("id", missing);
        (extraAtts ?? []).forEach((a) => attemptStatusMap.set(a.id, a.status));
      }
    }

    const queueRows: QueueRow[] = (allReqs ?? []).map((r) => {
      const attemptStatus = r.attempt_id ? attemptStatusMap.get(r.attempt_id) ?? null : null;
      let derived: QueueStatus = r.status as QueueStatus;
      if (r.status === "approved") {
        if (attemptStatus === "submitted") derived = "completed";
        else if (attemptStatus === "in_progress" || attemptStatus === "paused") derived = "active";
        else derived = "approved";
      } else if (r.status === "pending") {
        derived = "waiting";
      }
      return {
        request_id: r.id,
        test_id: r.test_id,
        test_title: titleMap.get(r.test_id) ?? "Test",
        student_id: r.student_id,
        student_name: displayName(allProfMap.get(r.student_id) ?? null),
        student_email: allProfMap.get(r.student_id)?.email ?? "",
        requested_at: r.requested_at,
        reviewed_at: r.reviewed_at,
        status: derived,
        attempt_id: r.attempt_id,
        attempt_status: attemptStatus,
      };
    });
    setQueue(queueRows);

    // ---- Audit log ----
    const { data: auditRows } = await supabase
      .from("approval_audit")
      .select("id,created_at,test_id,student_id,actor_id,action,from_status,to_status")
      .in("test_id", testIds)
      .order("created_at", { ascending: false })
      .limit(50);

    const actorIds = Array.from(
      new Set((auditRows ?? []).map((a) => a.actor_id).filter((x): x is string => !!x)),
    );
    const actorProfMap = new Map<string, Profile>();
    if (actorIds.length > 0) {
      const { data: ap } = await supabase
        .from("profiles").select("id,email,full_name,avatar_url").in("id", actorIds);
      (ap ?? []).forEach((p) => actorProfMap.set(p.id, p as Profile));
    }
    setAudit((auditRows ?? []).map((a) => ({
      id: a.id,
      created_at: a.created_at,
      test_id: a.test_id,
      test_title: titleMap.get(a.test_id) ?? "Test",
      student_id: a.student_id,
      student_name: displayName(allProfMap.get(a.student_id) ?? null),
      actor_id: a.actor_id,
      actor_name: a.actor_id ? displayName(actorProfMap.get(a.actor_id) ?? null) : "System",
      action: a.action,
      from_status: a.from_status,
      to_status: a.to_status,
    })));

    setLoading(false);
  }, [user]);

  useEffect(() => { void reload(); }, [reload]);

  const handleReview = useCallback(async (requestId: string, approve: boolean) => {
    setReviewing(requestId);
    try {
      const { error } = await supabase.rpc("review_start_request", {
        _request_id: requestId, _approve: approve,
      });
      if (error) throw error;
      toast.success(approve ? "Student approved." : "Request rejected.");
      await reload();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Action failed";
      console.error("review_start_request failed", e);
      toast.error(msg);
    } finally {
      setReviewing(null);
    }
  }, [reload]);

  const handleEmergency = useCallback(async (attemptId: string, action: EmergencyAction) => {
    const reason = window.prompt(
      action === "cancel"
        ? "Reason for cancelling this active attempt"
        : "Reason for pausing this active attempt",
      action === "cancel" ? "Cancelled by faculty" : "Paused by faculty",
    );
    if (reason === null) return;
    setReviewing(attemptId);
    try {
      const { error } = await (supabase.rpc as any)("faculty_control_attempt", {
        _attempt_id: attemptId,
        _action: action,
        _reason: reason.trim() || (action === "cancel" ? "Cancelled by faculty" : "Paused by faculty"),
      });
      if (error) throw error;
      toast.success(action === "cancel" ? "Attempt cancelled." : "Attempt paused.");
      await reload();
    } catch (e) {
      console.error("faculty_control_attempt failed", e);
      toast.error(e instanceof Error ? e.message : "Emergency action failed");
    } finally {
      setReviewing(null);
    }
  }, [reload]);

  const clearAuditHistory = useCallback(async () => {
    if (!window.confirm("Clear approval history for your tests?")) return;
    setClearingAudit(true);
    try {
      const { data, error } = await (supabase.rpc as any)("clear_approval_audit", { _test_id: null });
      if (error) throw error;
      toast.success(`Cleared ${data ?? 0} audit log entr${data === 1 ? "y" : "ies"}.`);
      await reload();
    } catch (e) {
      console.error("clear_approval_audit failed", e);
      toast.error(e instanceof Error ? e.message : "Could not clear history");
    } finally {
      setClearingAudit(false);
    }
  }, [reload]);

  // Realtime: refresh on snapshot/event/attempt/request/audit changes
  useEffect(() => {
    const ch = supabase
      .channel("faculty-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "proctor_events" }, () => void reload())
      .on("postgres_changes", { event: "*", schema: "public", table: "attempt_snapshots" }, () => void reload())
      .on("postgres_changes", { event: "*", schema: "public", table: "attempts" }, () => void reload())
      .on("postgres_changes", { event: "*", schema: "public", table: "start_requests" }, () => void reload())
      .on("postgres_changes", { event: "*", schema: "public", table: "approval_audit" }, () => void reload())
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [reload]);

  const filteredEvents = useMemo(() => {
    let list = events;
    if (filter !== "all") list = list.filter((e) => e.kind === filter);
    if (selectedAttempt) list = list.filter((e) => e.attempt_id === selectedAttempt);
    return list;
  }, [events, filter, selectedAttempt]);

  const counts = useMemo(() => {
    const phone = events.filter((e) => e.kind === "phone").length;
    const multi = events.filter((e) => e.kind === "multi_person").length;
    return { phone, multi, total: events.length };
  }, [events]);

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Live proctoring view</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
            Active sessions
          </h1>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="h-2 w-2 rounded-full bg-success animate-pulse" />
          <span className="text-muted-foreground">Realtime · snapshot transport</span>
        </div>
      </header>

      {/* Pending start requests */}
      {pending.length > 0 && (
        <div className="rounded-3xl border border-primary/30 bg-primary/5 p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display font-semibold">Pending start requests</h2>
            <span className="text-xs text-muted-foreground">{pending.length} waiting</span>
          </div>
          <div className="space-y-2">
            {pending.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 rounded-xl bg-background border border-border px-4 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">{r.student_name}</div>
                  <div className="text-xs text-muted-foreground truncate">
                    {r.student_email && <span className="font-mono">{r.student_email}</span>}
                    {r.student_email && " · "}
                    {r.test_title} · {timeAgo(r.requested_at)}
                  </div>
                </div>
                <div className="flex gap-2 shrink-0">
                  <button
                    disabled={reviewing === r.id}
                    onClick={() => void handleReview(r.id, false)}
                    className="px-3 py-1.5 text-xs rounded-lg border border-border hover:bg-secondary disabled:opacity-50"
                  >
                    Reject
                  </button>
                  <button
                    disabled={reviewing === r.id}
                    onClick={() => void handleReview(r.id, true)}
                    className="px-3 py-1.5 text-xs rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    {reviewing === r.id ? "…" : "Approve"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Approval queue: every student per test with status + actions */}
      <ApprovalQueue
        rows={queue}
        reviewing={reviewing}
        onReview={(id, approve) => void handleReview(id, approve)}
        onEmergency={(attemptId, action) => void handleEmergency(attemptId, action)}
      />

      {/* Audit log */}
      <AuditLog rows={audit} clearing={clearingAudit} onClear={clearAuditHistory} />

      {/* Live grid */}
      {loading ? (
        <div className="rounded-3xl bg-background border border-border p-10 text-center text-sm text-muted-foreground">Loading…</div>
      ) : cards.length === 0 ? (
        <div className="rounded-3xl bg-background border border-border p-10 text-center text-sm text-muted-foreground">
          No active sessions. When students start a viva, their feed appears here.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {cards.map((c) => {
            const active = selectedAttempt === c.attempt_id;
            return (
              <motion.button
                key={c.attempt_id}
                layout
                onClick={() => setSelectedAttempt(active ? null : c.attempt_id)}
                className={`text-left rounded-2xl overflow-hidden border ${active ? "border-primary ring-4 ring-primary/15" : "border-border"} bg-background card-lift`}
              >
                <div className="aspect-video bg-black relative">
                  {c.latest_snapshot_url ? (
                    <img src={c.latest_snapshot_url} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-muted-foreground text-xs">Awaiting frame…</div>
                  )}
                  <div className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/60 text-white text-[10px] font-medium flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-destructive animate-pulse" /> LIVE
                  </div>
                  {(c.phone_strikes > 0 || c.multi_strikes > 0) && (
                    <div className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-destructive text-destructive-foreground text-[10px] font-mono">
                      Phone {c.phone_strikes} · Multi {c.multi_strikes}
                    </div>
                  )}
                </div>
                <div className="p-3">
                  <div className="text-sm font-semibold truncate">{c.student_name}</div>
                  <div className="text-xs text-muted-foreground truncate">{c.test_title}</div>
                </div>
              </motion.button>
            );
          })}
        </div>
      )}

      {/* Timeline */}
      <div className="rounded-3xl bg-background border border-border overflow-hidden">
        <div className="px-6 py-4 border-b border-border flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display font-semibold">Violation timeline</h2>
            <div className="text-xs text-muted-foreground mt-0.5">
              {counts.total} events · Phone {counts.phone} · Multi {counts.multi}
              {selectedAttempt && " · filtered to selected student"}
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            {(["all", "phone", "multi_person"] as FilterKind[]).map((k) => (
              <button
                key={k}
                onClick={() => setFilter(k)}
                className={`px-3 py-1.5 rounded-lg font-medium transition-colors ${
                  filter === k ? "bg-foreground text-primary-foreground" : "text-muted-foreground hover:bg-secondary"
                }`}
              >
                {k === "all" ? "All" : k === "phone" ? "Phone" : "Multi-person"}
              </button>
            ))}
            {selectedAttempt && (
              <button onClick={() => setSelectedAttempt(null)} className="px-3 py-1.5 rounded-lg text-muted-foreground hover:bg-secondary">
                Clear
              </button>
            )}
          </div>
        </div>
        {filteredEvents.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-muted-foreground">No events match this filter.</div>
        ) : (
          <div className="divide-y divide-border max-h-[28rem] overflow-y-auto">
            <AnimatePresence initial={false}>
              {filteredEvents.map((e) => (
                <motion.div
                  key={e.id}
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0 }}
                  className="px-6 py-3 flex items-center justify-between text-sm"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${e.kind === "phone" ? "bg-destructive/15 text-destructive" : e.kind === "multi_person" ? "bg-warning/20 text-warning-foreground" : "bg-secondary text-muted-foreground"}`}>
                      {e.kind === "phone" ? "PHONE" : e.kind === "multi_person" ? "MULTI" : e.kind === "no_person" ? "ABSENT" : "RECON"}
                    </span>
                    <button
                      onClick={() => setSelectedAttempt(e.attempt_id)}
                      className="font-medium truncate hover:underline"
                    >
                      {e.student_name}
                    </button>
                    <span className="text-xs text-muted-foreground font-mono">
                      {e.confidence !== null && `conf ${Number(e.confidence).toFixed(2)}`}
                      {e.person_count !== null && ` · ${e.person_count}p`}
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground">{timeAgo(e.created_at)}</span>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  );
}

function timeAgo(iso: string) {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function statusBadge(s: QueueStatus) {
  const map: Record<QueueStatus, { label: string; cls: string }> = {
    waiting:   { label: "Waiting",   cls: "bg-warning/15 text-warning-foreground border-warning/30" },
    approved:  { label: "Approved",  cls: "bg-primary/15 text-primary border-primary/30" },
    active:    { label: "Active",    cls: "bg-success/15 text-success-foreground border-success/30" },
    completed: { label: "Completed", cls: "bg-secondary text-muted-foreground border-border" },
    rejected:  { label: "Rejected",  cls: "bg-destructive/15 text-destructive border-destructive/30" },
    expired:   { label: "Expired",   cls: "bg-secondary text-muted-foreground border-border" },
    cancelled: { label: "Cancelled", cls: "bg-secondary text-muted-foreground border-border" },
  };
  const v = map[s] ?? map.waiting;
  return (
    <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono uppercase border ${v.cls}`}>
      {v.label}
    </span>
  );
}

interface ApprovalQueueProps {
  rows: QueueRow[];
  reviewing: string | null;
  onReview: (requestId: string, approve: boolean) => void;
  onEmergency: (attemptId: string, action: EmergencyAction) => void;
}

function ApprovalQueue({ rows, reviewing, onReview, onEmergency }: ApprovalQueueProps) {
  const grouped = useMemo(() => {
    const m = new Map<string, { test_title: string; rows: QueueRow[] }>();
    rows.forEach((r) => {
      const g = m.get(r.test_id);
      if (g) g.rows.push(r);
      else m.set(r.test_id, { test_title: r.test_title, rows: [r] });
    });
    return Array.from(m.entries());
  }, [rows]);

  if (rows.length === 0) return null;

  return (
    <div className="rounded-3xl bg-background border border-border overflow-hidden">
      <div className="px-6 py-4 border-b border-border">
        <h2 className="font-display font-semibold">Approval queue</h2>
        <div className="text-xs text-muted-foreground mt-0.5">
          Every student grouped by test · only one student can be active per test at any time
        </div>
      </div>
      <div className="divide-y divide-border">
        {grouped.map(([testId, g]) => {
          const hasActive = g.rows.some((r) => r.status === "active" || r.status === "approved");
          return (
            <div key={testId} className="px-6 py-4">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold">{g.test_title}</h3>
                {hasActive && (
                  <span className="text-[10px] font-mono text-warning-foreground bg-warning/15 border border-warning/30 px-2 py-0.5 rounded-md">
                    SLOT BUSY
                  </span>
                )}
              </div>
              <ul className="space-y-1.5">
                {g.rows.map((r) => {
                  const canAct = r.status === "waiting";
                  const blockedApprove = canAct && hasActive;
                  return (
                    <li
                      key={r.request_id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2"
                    >
                      <div className="min-w-0 flex items-center gap-3">
                        {statusBadge(r.status)}
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">{r.student_name}</div>
                          <div className="text-[11px] text-muted-foreground truncate">
                            {r.student_email && <span className="font-mono">{r.student_email}</span>}
                            {r.student_email && " · "}
                            req {timeAgo(r.requested_at)}
                            {r.reviewed_at && ` · reviewed ${timeAgo(r.reviewed_at)}`}
                          </div>
                        </div>
                      </div>
                      {canAct ? (
                        <div className="flex gap-2 shrink-0">
                          <button
                            disabled={reviewing === r.request_id}
                            onClick={() => onReview(r.request_id, false)}
                            className="px-3 py-1 text-xs rounded-lg border border-border hover:bg-secondary disabled:opacity-50"
                          >
                            Reject
                          </button>
                          <button
                            disabled={reviewing === r.request_id || blockedApprove}
                            onClick={() => onReview(r.request_id, true)}
                            title={blockedApprove ? "Another student is currently active" : ""}
                            className="px-3 py-1 text-xs rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {reviewing === r.request_id ? "…" : "Approve"}
                          </button>
                        </div>
                      ) : r.status === "active" && r.attempt_id ? (
                        <div className="flex gap-2 shrink-0">
                          <button
                            disabled={reviewing === r.attempt_id}
                            onClick={() => onEmergency(r.attempt_id!, "pause")}
                            className="px-3 py-1 text-xs rounded-lg border border-warning/40 text-warning-foreground hover:bg-warning/10 disabled:opacity-50"
                          >
                            Pause
                          </button>
                          <button
                            disabled={reviewing === r.attempt_id}
                            onClick={() => onEmergency(r.attempt_id!, "cancel")}
                            className="px-3 py-1 text-xs rounded-lg border border-destructive/40 text-destructive hover:bg-destructive/10 disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AuditLog({ rows, clearing, onClear }: { rows: AuditRow[]; clearing: boolean; onClear: () => void }) {
  if (rows.length === 0) return null;
  return (
    <div className="rounded-3xl bg-background border border-border overflow-hidden">
      <div className="px-6 py-4 border-b border-border flex items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-semibold">Approval audit log</h2>
          <div className="text-xs text-muted-foreground mt-0.5">
            Most recent 50 status transitions
          </div>
        </div>
        <button
          disabled={clearing}
          onClick={onClear}
          className="px-3 py-1.5 text-xs rounded-lg border border-destructive/40 text-destructive hover:bg-destructive/10 disabled:opacity-50"
        >
          {clearing ? "Clearing…" : "Delete history"}
        </button>
      </div>
      <div className="divide-y divide-border max-h-80 overflow-y-auto">
        {rows.map((a) => (
          <div key={a.id} className="px-6 py-2.5 flex items-center justify-between gap-3 text-sm">
            <div className="min-w-0 flex items-center gap-3">
              <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded uppercase ${
                a.action === "approved" ? "bg-primary/15 text-primary"
                : a.action === "rejected" ? "bg-destructive/15 text-destructive"
                : a.action === "completed" ? "bg-success/15 text-success-foreground"
                : "bg-secondary text-muted-foreground"
              }`}>
                {a.action}
              </span>
              <span className="font-medium truncate">{a.student_name}</span>
              <span className="text-xs text-muted-foreground truncate">
                {a.test_title} · by {a.actor_name}
                {a.from_status && a.to_status && ` · ${a.from_status} → ${a.to_status}`}
              </span>
            </div>
            <span className="text-xs text-muted-foreground shrink-0">{timeAgo(a.created_at)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
