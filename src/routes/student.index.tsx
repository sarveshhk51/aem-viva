import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import {
  Mic,
  Clock,
  FileText,
  Sparkles,
  ArrowRight,
  PlusCircle,
  Users,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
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

interface ClassroomData {
  id: string;
  name: string;
  code: string;
  students: { id: string; full_name: string }[];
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
  const [classrooms, setClassrooms] = useState<ClassroomData[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const { data: enr } = await supabase
      .from("enrollments")
      .select("classroom_id")
      .eq("student_id", user.id);
    const ids = (enr ?? []).map((e) => e.classroom_id);
    if (ids.length === 0) {
      setExams([]);
      setClassrooms([]);
      setLoading(false);
      return;
    }

    // Fetch classrooms and their students
    const { data: cls } = await supabase.from("classrooms").select("id,name,code").in("id", ids);

    const { data: allEnr } = await supabase
      .from("enrollments")
      .select("classroom_id,student_id")
      .in("classroom_id", ids);

    const allStudentIds = [...new Set((allEnr ?? []).map((e) => e.student_id))];
    const { data: profs } = await supabase
      .from("profiles")
      .select("id,full_name")
      .in("id", allStudentIds);

    const profMap = new Map<string, string>();
    (profs ?? []).forEach((p) => profMap.set(p.id, p.full_name));

    const classroomList: ClassroomData[] = (cls ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      code: c.code,
      students: (allEnr ?? [])
        .filter((e) => e.classroom_id === c.id)
        .map((e) => ({ id: e.student_id, full_name: profMap.get(e.student_id) ?? "Unknown" }))
        .sort((a, b) => a.full_name.localeCompare(b.full_name)),
    }));
    setClassrooms(classroomList);

    const nameMap = new Map<string, string>();
    (cls ?? []).forEach((c) => nameMap.set(c.id, c.name));

    const { data: t } = await supabase
      .from("tests")
      .select(
        "id,classroom_id,title,description,duration_minutes,questions_per_student,pool_question_ids,status,starts_at,ends_at,created_at",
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
        .map((a) => a.test_id),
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
        })),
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
      .on("postgres_changes", { event: "*", schema: "public", table: "tests" }, () => void load())
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [load]);

  const firstName = displayName(profile, user?.email).split(" ")[0];

  return (
    <div className="space-y-12">
      {/* Greeting + stats */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Welcome back, {firstName}</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight mt-1">
            Student Dashboard
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <StatPill label="Classrooms" value={classrooms.length} />
          <StatPill label="Active vivas" value={exams.length} />
        </div>
      </header>

      {/* Classrooms Section */}
      <section className="space-y-5">
        <div className="flex items-center gap-2">
          <Users className="h-5 w-5 text-primary" />
          <h2 className="font-display text-xl font-semibold tracking-tight">My Classrooms</h2>
        </div>
        {loading ? (
          <CardSkeletonGrid count={3} />
        ) : classrooms.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-border/60 p-8 text-center bg-card/50">
            <p className="text-sm text-muted-foreground">You haven't joined any classrooms yet.</p>
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {classrooms.map((c) => (
              <ClassroomCard key={c.id} classroom={c} />
            ))}
          </div>
        )}
      </section>

      {/* Tests Section */}
      <section className="space-y-5">
        <div className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-primary" />
          <h2 className="font-display text-xl font-semibold tracking-tight">Active Vivas</h2>
        </div>
        {loading ? (
          <CardSkeletonGrid count={3} />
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
                  show: {
                    opacity: 1,
                    y: 0,
                    transition: { duration: 0.35, ease: [0.2, 0.8, 0.2, 1] },
                  },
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
      </section>
    </div>
  );
}

function StatPill({ label, value }: { label: string; value: number }) {
  return (
    <div className="px-3.5 py-2 rounded-2xl glass border border-border/60 text-right">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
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

function ClassroomCard({ classroom }: { classroom: ClassroomData }) {
  const [expanded, setExpanded] = useState(false);
  const { students } = classroom;
  const visibleStudents = expanded ? students : students.slice(0, 5);
  const hasMore = students.length > 5;

  return (
    <motion.article
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      className="group rounded-3xl bg-card border border-border/60 overflow-hidden shadow-soft card-lift p-5 flex flex-col h-fit cursor-pointer relative"
      onClick={() => setExpanded(!expanded)}
    >
      <div className="absolute top-0 right-0 p-4 opacity-0 group-hover:opacity-100 transition-opacity">
        <div className="text-[10px] font-bold text-primary flex items-center gap-1">
          {expanded ? "Collapse" : "View Students"}{" "}
          <ArrowRight
            className={`h-3 w-3 transition-transform ${expanded ? "-rotate-90" : "rotate-90"}`}
          />
        </div>
      </div>

      <div className="flex items-start gap-4 mb-4">
        <div className="h-12 w-12 rounded-2xl bg-primary/10 flex items-center justify-center text-primary shadow-sm border border-primary/20">
          <Users className="h-6 w-6" />
        </div>
        <div className="min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground bg-muted/50 px-2 py-0.5 rounded-md border border-border/40">
            {classroom.code}
          </span>
          <h3 className="font-display text-lg font-semibold tracking-tight mt-1 truncate">
            {classroom.name}
          </h3>
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
          <Users className="h-3 w-3" />
          Students Joined ({students.length})
        </p>
        <div className="space-y-1">
          {visibleStudents.map((s) => (
            <div
              key={s.id}
              className="text-sm text-muted-foreground py-0.5 border-b border-border/30 last:border-0 truncate"
            >
              {s.full_name}
            </div>
          ))}
          {hasMore && (
            <button
              type="button"
              className="w-full mt-2 text-[11px] font-bold text-primary uppercase tracking-wider flex items-center justify-center gap-1 hover:opacity-80 transition-opacity"
            >
              {expanded ? (
                <>
                  Show Less <ChevronUp className="h-3 w-3" />
                </>
              ) : (
                <>
                  Show {students.length - 5} More <ChevronDown className="h-3 w-3" />
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </motion.article>
  );
}

function CardSkeletonGrid({ count = 6 }: { count?: number }) {
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }).map((_, i) => (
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
      <h2 className="font-display text-xl font-semibold tracking-tight">No active exams yet</h2>
      <p className="mt-2 text-sm text-muted-foreground max-w-md mx-auto">
        Join a classroom with the 6-character code from your faculty to see published vivas here.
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
