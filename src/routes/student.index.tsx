import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { Mic, Clock, FileText, Sparkles, ArrowRight, PlusCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, displayName } from "@/lib/auth";
import examNetworks from "@/assets/exam-networks.jpg";
import examOop from "@/assets/exam-oop.jpg";
import examDefault from "@/assets/exam-default.jpg";

export const Route = createFileRoute("/student/")({
  head: () => ({
    meta: [
      { title: "Dashboard — VivaAI" },
      { name: "description", content: "All active vivas, results, and your classrooms." },
    ],
  }),
  component: DashboardPage,
});

interface ExamCard {
  id: string;
  classroom_id: string;
  classroom_name: string;
  title: string;
  description: string | null;
  duration_minutes: number;
  questions_per_student: number;
  pool_size: number;
  starts_at: string | null;
  ends_at: string | null;
}

type ExamStatus = "active" | "upcoming" | "ended";

function statusOf(e: Pick<ExamCard, "starts_at" | "ends_at">): ExamStatus {
  const now = Date.now();
  if (e.ends_at && new Date(e.ends_at).getTime() < now) return "ended";
  if (e.starts_at && new Date(e.starts_at).getTime() > now) return "upcoming";
  return "active";
}

const THUMBS = [examNetworks, examOop, examDefault];
function thumbFor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return THUMBS[h % THUMBS.length];
}

function DashboardPage() {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const [exams, setExams] = useState<ExamCard[]>([]);
  const [classroomCount, setClassroomCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const { data: enr } = await supabase
      .from("enrollments")
      .select("classroom_id")
      .eq("student_id", user.id);
    const ids = (enr ?? []).map((e) => e.classroom_id);
    setClassroomCount(ids.length);
    if (ids.length === 0) {
      setExams([]);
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
        "id,classroom_id,title,description,duration_minutes,questions_per_student,pool_question_ids,status,starts_at,ends_at,created_at"
      )
      .in("classroom_id", ids)
      .eq("status", "published")
      .order("created_at", { ascending: false });

    // Fetch existing attempts for these tests by this student
    const testIds = (t ?? []).map((test) => test.id);
    const { data: atts } = await supabase
      .from("attempts")
      .select("test_id,status")
      .eq("student_id", user.id)
      .in("test_id", testIds);

    const submittedTestIds = new Set(
      (atts ?? [])
        .filter((a) => a.status === "submitted" || a.status === "locked")
        .map((a) => a.test_id)
    );

    setExams(
      (t ?? [])
        .filter((row) => !submittedTestIds.has(row.id))
        .map((row) => ({
          id: row.id,
          classroom_id: row.classroom_id,
          classroom_name: nameMap.get(row.classroom_id) ?? "Classroom",
          title: row.title,
          description: row.description,
          duration_minutes: row.duration_minutes,
          questions_per_student: row.questions_per_student,
          pool_size: (row.pool_question_ids ?? []).length,
          starts_at: row.starts_at,
          ends_at: row.ends_at,
        }))
    );
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  // Realtime: re-fetch when tests change
  useEffect(() => {
    const channel = supabase
      .channel("dashboard-tests")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tests" },
        () => void load(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [load]);

  const firstName = displayName(profile, user?.email).split(" ")[0];

  return (
    <div className="space-y-8">
      {/* Greeting + stats */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Welcome back, {firstName}</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight mt-1">
            All Active Exams
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <StatPill label="Classrooms" value={classroomCount} />
          <StatPill label="Active vivas" value={exams.length} />
        </div>
      </header>

      {/* Cards */}
      {loading ? (
        <CardSkeletonGrid />
      ) : exams.length === 0 ? (
        <EmptyState onJoin={() => navigate({ to: "/student/join" })} />
      ) : (
        <motion.div
          initial="hidden"
          animate="show"
          variants={{
            hidden: {},
            show: { transition: { staggerChildren: 0.06 } },
          }}
          className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3"
        >
          {exams.map((e) => (
            <motion.article
              key={e.id}
              variants={{
                hidden: { opacity: 0, y: 14 },
                show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.2, 0.8, 0.2, 1] } },
              }}
              className="group rounded-3xl bg-card border border-border/60 overflow-hidden shadow-soft card-lift"
            >
              <Link
                to="/student/tests"
                preload="intent"
                className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-3xl"
              >
                <div className="relative aspect-[16/9] overflow-hidden">
                  <img
                    src={thumbFor(e.id)}
                    alt=""
                    width={768}
                    height={432}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/30 via-transparent to-transparent" />
                  <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-background/85 backdrop-blur text-[10px] font-semibold uppercase tracking-wider">
                    <Mic className="h-3 w-3 text-primary" />
                    Viva Test
                  </span>
                  <StatusPill status={statusOf(e)} />
                </div>
                <div className="p-5">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1">
                    {e.classroom_name}
                  </p>
                  <h3 className="font-display text-lg font-semibold tracking-tight line-clamp-1">
                    {e.title}
                  </h3>
                  {e.description && (
                    <p className="text-sm text-muted-foreground mt-1 line-clamp-2">
                      {e.description}
                    </p>
                  )}
                  <div className="mt-4 flex items-center justify-between text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <FileText className="h-3.5 w-3.5" />
                      {e.questions_per_student} Qs
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5" />
                      {e.duration_minutes} min
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5" />
                      Pool {e.pool_size}
                    </span>
                  </div>
                  <div className="mt-5 flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">AI evaluated</span>
                    <span className="inline-flex items-center gap-1 text-sm font-semibold text-primary group-hover:translate-x-0.5 transition-transform">
                      Start <ArrowRight className="h-4 w-4" />
                    </span>
                  </div>
                </div>
              </Link>
            </motion.article>
          ))}
        </motion.div>
      )}
    </div>
  );
}

function StatPill({ label, value }: { label: string; value: number }) {
  return (
    <div className="px-3.5 py-2 rounded-2xl glass border border-border/60 text-right">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <div className="font-display text-base font-semibold leading-tight">{value}</div>
    </div>
  );
}

function StatusPill({ status }: { status: ExamStatus }) {
  const map: Record<ExamStatus, { label: string; cls: string; dot: string }> = {
    active: {
      label: "Active",
      cls: "bg-success/15 text-success border-success/30",
      dot: "bg-success animate-pulse",
    },
    upcoming: {
      label: "Upcoming",
      cls: "bg-warning/15 text-warning-foreground border-warning/30",
      dot: "bg-warning",
    },
    ended: {
      label: "Ended",
      cls: "bg-destructive/10 text-destructive border-destructive/30",
      dot: "bg-destructive",
    },
  };
  const s = map[status];
  return (
    <span
      className={`absolute top-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full backdrop-blur text-[10px] font-semibold uppercase tracking-wider border ${s.cls}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
      {s.label}
    </span>
  );
}

function CardSkeletonGrid() {
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={i}
          className="rounded-3xl bg-card border border-border/60 overflow-hidden shadow-soft"
        >
          <div className="aspect-[16/9] bg-muted animate-pulse" />
          <div className="p-5 space-y-3">
            <div className="h-3 w-20 bg-muted animate-pulse rounded" />
            <div className="h-5 w-3/4 bg-muted animate-pulse rounded" />
            <div className="h-3 w-1/2 bg-muted animate-pulse rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}

function EmptyState({ onJoin }: { onJoin: () => void }) {
  return (
    <div className="rounded-3xl glass-strong border border-border/60 p-12 text-center">
      <div className="mx-auto h-14 w-14 rounded-2xl bg-[var(--gradient-primary)] flex items-center justify-center text-primary-foreground shadow-glow mb-5">
        <PlusCircle className="h-6 w-6" />
      </div>
      <h2 className="font-display text-xl font-semibold tracking-tight">
        No active exams yet
      </h2>
      <p className="mt-2 text-sm text-muted-foreground max-w-md mx-auto">
        Join a classroom with the 6-character code from your faculty to see
        published vivas here.
      </p>
      <button
        onClick={onJoin}
        className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-foreground text-primary-foreground text-sm font-medium hover:opacity-90"
      >
        Join a classroom
        <ArrowRight className="h-4 w-4" />
      </button>
    </div>
  );
}
