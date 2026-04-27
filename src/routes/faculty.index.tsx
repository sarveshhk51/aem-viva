import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Pencil, Check, X, Trash2, Power } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, displayName, type Profile } from "@/lib/auth";

export const Route = createFileRoute("/faculty/")({
  component: FacultyOverview,
});

interface Classroom {
  id: string;
  name: string;
  description: string | null;
  code: string;
  is_active: boolean;
  created_at: string;
}

interface JoinedStudent {
  enrollment_id: string;
  student_id: string;
  joined_at: string;
  full_name: string;
  email: string;
}

function generateCode(len = 6) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
  let out = "";
  for (let i = 0; i < len; i++)
    out += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
  return out;
}

function FacultyOverview() {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [activeClassroom, setActiveClassroom] = useState<Classroom | null>(null);
  const [joined, setJoined] = useState<JoinedStudent[]>([]);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Apply a partial update to a classroom both locally and in DB
  async function patchClassroom(id: string, patch: Partial<Classroom>): Promise<void> {
    const prevList = classrooms;
    const prevActive = activeClassroom;
    // Optimistic local update
    setClassrooms((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    setActiveClassroom((c) => (c && c.id === id ? { ...c, ...patch } : c));
    const { error } = await supabase.from("classrooms").update(patch).eq("id", id);
    if (error) {
      // Rollback
      setClassrooms(prevList);
      setActiveClassroom(prevActive);
      toast.error(error.message);
      throw error;
    }
  }

  const startRename = () => {
    if (!activeClassroom) return;
    setRenameValue(activeClassroom.name);
    setRenaming(true);
  };

  const saveRename = async () => {
    if (!activeClassroom) return;
    const next = renameValue.trim();
    if (next.length < 2) {
      toast.error("Name must be at least 2 characters.");
      return;
    }
    if (next === activeClassroom.name) {
      setRenaming(false);
      return;
    }
    try {
      await patchClassroom(activeClassroom.id, { name: next });
      toast.success("Classroom renamed.");
      setRenaming(false);
    } catch {
      /* error already toasted */
    }
  };

  const toggleActive = async () => {
    if (!activeClassroom) return;
    const next = !activeClassroom.is_active;
    try {
      await patchClassroom(activeClassroom.id, { is_active: next });
      toast.success(next ? "Classroom reopened for joins." : "Classroom closed for new joins.");
    } catch {
      /* error already toasted */
    }
  };

  const deleteClassroom = async () => {
    if (!activeClassroom) return;
    const id = activeClassroom.id;
    const name = activeClassroom.name;
    const { error } = await supabase.from("classrooms").delete().eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    const remaining = classrooms.filter((c) => c.id !== id);
    setClassrooms(remaining);
    setActiveClassroom(remaining[0] ?? null);
    setConfirmDelete(false);
    toast.success(`Classroom "${name}" deleted.`);
  };

  // Load classrooms
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from("classrooms")
        .select("id,name,description,code,is_active,created_at")
        .eq("faculty_id", user.id)
        .order("created_at", { ascending: false });
      if (cancelled) return;
      if (error) {
        toast.error(error.message);
      } else {
        setClassrooms(data ?? []);
        setActiveClassroom((data && data[0]) ?? null);
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Load joined students for active classroom + realtime
  useEffect(() => {
    if (!activeClassroom) {
      setJoined([]);
      return;
    }
    let cancelled = false;

    async function loadEnrollments(classroomId: string) {
      const { data: enr } = await supabase
        .from("enrollments")
        .select("id,student_id,joined_at")
        .eq("classroom_id", classroomId)
        .order("joined_at", { ascending: false });

      if (!enr || enr.length === 0) {
        if (!cancelled) setJoined([]);
        return;
      }

      const ids = enr.map((e) => e.student_id);
      const { data: profs } = await supabase
        .from("profiles")
        .select("id,email,full_name,avatar_url")
        .in("id", ids);

      const profMap = new Map<string, Profile>();
      (profs ?? []).forEach((p) => profMap.set(p.id, p as Profile));

      if (cancelled) return;
      setJoined(
        enr.map((e) => {
          const p = profMap.get(e.student_id) ?? null;
          return {
            enrollment_id: e.id,
            student_id: e.student_id,
            joined_at: e.joined_at,
            full_name: displayName(p),
            email: p?.email ?? "",
          };
        })
      );
    }

    void loadEnrollments(activeClassroom.id);

    const channel = supabase
      .channel(`enrollments-${activeClassroom.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "enrollments",
          filter: `classroom_id=eq.${activeClassroom.id}`,
        },
        () => {
          void loadEnrollments(activeClassroom.id);
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [activeClassroom]);

  const copyCode = async () => {
    if (!activeClassroom) return;
    await navigator.clipboard.writeText(activeClassroom.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const createClassroom = async () => {
    if (!user) return;
    if (newName.trim().length < 2) {
      toast.error("Give your classroom a name.");
      return;
    }
    setCreating(true);
    let attempt = 0;
    let lastError: string | null = null;
    while (attempt < 5) {
      const code = generateCode(6);
      const { data, error } = await supabase
        .from("classrooms")
        .insert({
          faculty_id: user.id,
          name: newName.trim(),
          description: newDesc.trim() || null,
          code,
        })
        .select("id,name,description,code,is_active,created_at")
        .single();
      if (!error && data) {
        setClassrooms((c) => [data, ...c]);
        setActiveClassroom(data);
        setShowCreate(false);
        setNewName("");
        setNewDesc("");
        toast.success(`Classroom "${data.name}" created.`);
        setCreating(false);
        return;
      }
      // unique violation on code → retry
      if (error?.code === "23505") {
        attempt++;
        lastError = error.message;
        continue;
      }
      lastError = error?.message ?? "Failed to create classroom.";
      break;
    }
    toast.error(lastError ?? "Failed to create classroom.");
    setCreating(false);
  };

  const facultyName = displayName(profile, user?.email);

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Welcome back</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
            {facultyName}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCreate((s) => !s)}
            className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2.5 rounded-xl bg-background border border-border hover:border-foreground/30 transition-colors"
          >
            + New classroom
          </button>
          <button
            type="button"
            onClick={() => navigate({ to: "/faculty/generate" })}
            className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 transition-opacity"
          >
            + Question set
          </button>
        </div>
      </header>

      <AnimatePresence>
        {showCreate && (
          <motion.div
            initial={{ opacity: 0, y: -8, height: 0 }}
            animate={{ opacity: 1, y: 0, height: "auto" }}
            exit={{ opacity: 0, y: -8, height: 0 }}
            className="rounded-3xl bg-background border border-border p-6 shadow-soft overflow-hidden"
          >
            <h3 className="font-display font-semibold mb-4">New classroom</h3>
            <div className="grid md:grid-cols-2 gap-3">
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Classroom name (e.g. Neural Networks SY-A)"
                className="px-4 py-3 rounded-xl bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
              />
              <input
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Description (optional)"
                className="px-4 py-3 rounded-xl bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="text-sm font-medium px-4 py-2 rounded-xl text-muted-foreground hover:text-foreground hover:bg-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={createClassroom}
                disabled={creating}
                className="text-sm font-medium px-4 py-2 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-60"
              >
                {creating ? "Creating…" : "Create classroom"}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Stat cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Classrooms" value={String(classrooms.length)} change="Total" />
        <Stat label="Students joined" value={String(joined.length)} change="In this classroom" />
        <Stat label="Active code" value={activeClassroom?.code ?? "—"} change="Live" />
        <Stat label="Status" value={activeClassroom?.is_active ? "Open" : "Closed"} change="Joins" />
      </div>

      {/* Classrooms list */}
      {classrooms.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {classrooms.map((c) => (
            <button
              key={c.id}
              onClick={() => setActiveClassroom(c)}
              className={`text-sm px-3 py-1.5 rounded-full border transition-colors ${
                activeClassroom?.id === c.id
                  ? "bg-foreground text-primary-foreground border-foreground"
                  : "bg-background border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}

      {/* Classroom code */}
      {loading ? (
        <div className="rounded-3xl bg-background border border-border p-10 text-center text-sm text-muted-foreground">
          Loading…
        </div>
      ) : activeClassroom ? (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          className="rounded-3xl bg-foreground text-background p-8 md:p-10 relative overflow-hidden"
        >
          <div
            className="absolute inset-0 opacity-30"
            style={{ background: "var(--gradient-mesh)" }}
          />
          <div className="relative grid md:grid-cols-2 gap-6 items-center">
            <div>
              {renaming ? (
                <div className="flex items-center gap-2 mb-2">
                  <input
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void saveRename();
                      if (e.key === "Escape") setRenaming(false);
                    }}
                    className="text-sm bg-background/10 border border-background/30 text-background placeholder:text-background/40 px-3 py-1.5 rounded-lg focus:outline-none focus:border-background/60"
                  />
                  <button
                    onClick={saveRename}
                    aria-label="Save name"
                    className="h-8 w-8 rounded-lg bg-background text-foreground flex items-center justify-center hover:opacity-90"
                  >
                    <Check className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => setRenaming(false)}
                    aria-label="Cancel rename"
                    className="h-8 w-8 rounded-lg bg-background/15 text-background flex items-center justify-center hover:bg-background/25"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 mb-1">
                  <p className="text-sm text-background/60">{activeClassroom.name}</p>
                  <button
                    onClick={startRename}
                    aria-label="Rename classroom"
                    className="h-6 w-6 rounded-md text-background/60 hover:text-background hover:bg-background/15 flex items-center justify-center transition-colors"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                </div>
              )}
              <p className="text-xs text-background/50 mb-3">Classroom code</p>
              <div className="font-display text-5xl md:text-6xl font-semibold tracking-tight font-mono">
                {activeClassroom.code}
              </div>
              <p className="mt-3 text-sm text-background/70 max-w-md">
                Share this code with your students. They join instantly from the
                student portal.
              </p>
            </div>
            <div className="flex md:justify-end items-start gap-2 flex-wrap">
              <button
                onClick={copyCode}
                className="inline-flex items-center gap-2 text-sm font-medium px-5 py-3 rounded-xl bg-background text-foreground hover:opacity-90 transition-opacity"
              >
                {copied ? "Copied ✓" : "Copy code"}
              </button>
              <button
                onClick={toggleActive}
                title={activeClassroom.is_active ? "Close to new joins" : "Reopen joins"}
                className={`inline-flex items-center gap-2 text-sm font-medium px-4 py-3 rounded-xl border transition-colors ${
                  activeClassroom.is_active
                    ? "bg-background/10 text-background border-background/25 hover:bg-background/20"
                    : "bg-warning/20 text-warning-foreground border-warning/40 hover:bg-warning/30"
                }`}
              >
                <Power className="h-4 w-4" />
                {activeClassroom.is_active ? "Open" : "Closed"}
              </button>
              <button
                onClick={() => setConfirmDelete(true)}
                aria-label="Delete classroom"
                className="inline-flex items-center gap-2 text-sm font-medium px-4 py-3 rounded-xl bg-destructive/20 text-destructive-foreground border border-destructive/40 hover:bg-destructive/30 transition-colors"
              >
                <Trash2 className="h-4 w-4" />
                Delete
              </button>
            </div>
          </div>
        </motion.div>
      ) : (
        <div className="rounded-3xl bg-background border border-border p-10 text-center">
          <p className="text-sm text-muted-foreground">
            No classrooms yet. Click <span className="font-medium text-foreground">New classroom</span> to create your first one.
          </p>
        </div>
      )}

      {/* Joined students (live) */}
      {activeClassroom && (
        <div className="rounded-3xl bg-background border border-border overflow-hidden">
          <div className="px-6 py-4 border-b border-border flex items-center justify-between">
            <h2 className="font-display font-semibold">Joined students</h2>
            <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-success animate-pulse" />
              Live
            </span>
          </div>
          {joined.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-muted-foreground">
              No students joined yet. Share code{" "}
              <span className="font-mono font-medium text-foreground">
                {activeClassroom.code}
              </span>{" "}
              to get started.
            </div>
          ) : (
            <div className="divide-y divide-border">
              <AnimatePresence initial={false}>
                {joined.map((s) => (
                  <motion.div
                    key={s.enrollment_id}
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="px-6 py-4 flex items-center justify-between hover:bg-secondary/50 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <div className="h-9 w-9 rounded-full bg-accent text-accent-foreground text-sm font-semibold flex items-center justify-center">
                        {s.full_name.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <div className="text-sm font-medium">{s.full_name}</div>
                        <div className="text-xs text-muted-foreground">{s.email}</div>
                      </div>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {timeAgo(s.joined_at)}
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </div>
      )}

      {/* Delete classroom confirmation */}
      <AnimatePresence>
        {confirmDelete && activeClassroom && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setConfirmDelete(false)}
            className="fixed inset-0 z-50 bg-foreground/40 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-3xl bg-background border border-border p-6 shadow-elevated"
            >
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-2xl bg-destructive/15 text-destructive flex items-center justify-center shrink-0">
                  <Trash2 className="h-5 w-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-display text-lg font-semibold tracking-tight">
                    Delete "{activeClassroom.name}"?
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    This permanently removes the classroom, its enrollments, tests, and questions.
                    This cannot be undone.
                  </p>
                </div>
              </div>
              <div className="mt-6 flex justify-end gap-2">
                <button
                  onClick={() => setConfirmDelete(false)}
                  className="text-sm font-medium px-4 py-2 rounded-xl text-muted-foreground hover:text-foreground hover:bg-secondary"
                >
                  Cancel
                </button>
                <button
                  onClick={deleteClassroom}
                  className="text-sm font-medium px-4 py-2 rounded-xl bg-destructive text-destructive-foreground hover:opacity-90"
                >
                  Delete classroom
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Stat({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-2xl bg-background border border-border p-5 shadow-soft"
    >
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-2 font-display text-2xl md:text-3xl font-semibold tracking-tight truncate">
        {value}
      </div>
      <div className="mt-1 text-xs text-muted-foreground">{change}</div>
    </motion.div>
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
