import { createFileRoute } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Trash2, GripVertical, Plus, Sparkles, X } from "lucide-react";
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { generateQuestionsFromSyllabusFn } from "@/server/ai.functions";
import { ConfirmDialog } from "@/components/ConfirmDialog";

export const Route = createFileRoute("/faculty/generate")({
  component: GeneratePage,
});

type Difficulty = "easy" | "medium" | "hard";

interface Classroom {
  id: string;
  name: string;
  code: string;
}

interface QuestionRow {
  id: string;
  classroom_id: string;
  difficulty: Difficulty;
  topic: string | null;
  prompt: string;
  model_answer: string | null;
  max_marks: number;
  display_order: number;
}

const QUESTION_COLS =
  "id,classroom_id,difficulty,topic,prompt,model_answer,max_marks,display_order";

function GeneratePage() {
  const { user } = useAuth();
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [classroomId, setClassroomId] = useState<string>("");
  const [questions, setQuestions] = useState<QuestionRow[]>([]);
  const [loading, setLoading] = useState(false);

  // Syllabus inputs
  const [topicsInput, setTopicsInput] = useState("");
  const [notes, setNotes] = useState("");
  const [count, setCount] = useState(50);
  const [generating, setGenerating] = useState(false);
  const [genPhase, setGenPhase] = useState(0); // 0..3

  const [confirmDeleteQId, setConfirmDeleteQId] = useState<string | null>(null);

  // Publish wizard (multi-step)
  const [wizardStep, setWizardStep] = useState<0 | 1 | 2 | 3>(0); // 0 = closed
  const [testTitle, setTestTitle] = useState("");
  const [testDesc, setTestDesc] = useState("");
  const [perStudent, setPerStudent] = useState(10);
  const [marksPerQuestion, setMarksPerQuestion] = useState(10);
  const [duration, setDuration] = useState(15);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [publishing, setPublishing] = useState(false);

  // Load classrooms
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("classrooms")
        .select("id,name,code")
        .eq("faculty_id", user.id)
        .order("created_at", { ascending: false });
      if (cancelled) return;
      const list = data ?? [];
      setClassrooms(list);
      if (list[0]) setClassroomId(list[0].id);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Load questions for classroom
  const reloadQuestions = useCallback(async (cid: string) => {
    setLoading(true);
    const { data } = await supabase
      .from("questions")
      .select(QUESTION_COLS)
      .eq("classroom_id", cid)
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true });
    const rows = ((data ?? []) as unknown[]).map((r) => {
      const row = r as Omit<QuestionRow, "max_marks" | "display_order"> & {
        max_marks: number | string | null;
        display_order: number | string | null;
      };
      return {
        ...row,
        max_marks: row.max_marks == null ? 10 : Number(row.max_marks),
        display_order: row.display_order == null ? 0 : Number(row.display_order),
      } as QuestionRow;
    });
    setQuestions(rows);
    setSelectedIds(new Set(rows.map((q) => q.id)));
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!classroomId) {
      setQuestions([]);
      return;
    }
    void reloadQuestions(classroomId);
  }, [classroomId, reloadQuestions]);

  const generate = async () => {
    if (!classroomId) return;
    // Auth pre-check: avoid hitting the server function without a session.
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      toast.error("Your session expired. Please log in again.");
      window.location.href = "/login/faculty";
      return;
    }
    const topics = topicsInput
      .split(/[,\n]/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (topics.length === 0) {
      toast.error("Add at least one syllabus topic.");
      return;
    }
    if (generating) return; // debounce double-clicks
    setGenerating(true);
    setGenPhase(0);
    const t0 = performance.now();
    console.log("[generate] start", { topics: topics.length, count });
    const phaseTimer = setInterval(() => {
      setGenPhase((p) => (p < 2 ? p + 1 : p));
    }, 1400);
    try {
      const res = await generateQuestionsFromSyllabusFn({
        data: { classroomId, topics, notes, count },
      });
      setGenPhase(3);
      console.log("[generate] done", { ms: Math.round(performance.now() - t0), res });
      if (!res.ok) {
        toast.error(res.error);
      } else {
        toast.success(`Generated ${res.insertedCount} questions.`);
        await reloadQuestions(classroomId);
      }
    } catch (err) {
      console.error("[generate] failed", err);
      const msg = err instanceof Error ? err.message : "Generation failed";
      toast.error(
        msg.includes("401") || msg.toLowerCase().includes("unauthorized")
          ? "Session expired. Please log in again."
          : "Failed to generate questions. Please try again.",
      );
    } finally {
      clearInterval(phaseTimer);
      setGenerating(false);
      setGenPhase(0);
    }
  };

  const updateQuestion = useCallback(
    (id: string, patch: Partial<QuestionRow>) =>
      setQuestions((qs) => qs.map((q) => (q.id === id ? { ...q, ...patch } : q))),
    [],
  );

  const saveQuestion = async (q: QuestionRow) => {
    const { error } = await supabase
      .from("questions")
      .update({
        prompt: q.prompt,
        topic: q.topic,
        difficulty: q.difficulty,
        model_answer: q.model_answer,
        max_marks: q.max_marks,
      })
      .eq("id", q.id);
    if (error) toast.error(error.message);
    else toast.success("Saved.");
  };

  const performDeleteQuestion = async (id: string) => {
    const { error } = await supabase.from("questions").delete().eq("id", id);
    if (error) {
      toast.error(error.message);
    } else {
      setQuestions((qs) => qs.filter((q) => q.id !== id));
      setSelectedIds((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
      toast.success("Question deleted.");
    }
  };

  const addBlankQuestion = async (difficulty: Difficulty) => {
    if (!classroomId || !user) return;
    const maxOrder = questions.reduce((m, q) => Math.max(m, q.display_order), 0);
    const { data, error } = await supabase
      .from("questions")
      .insert({
        classroom_id: classroomId,
        created_by: user.id,
        type: "descriptive",
        difficulty,
        topic: "",
        prompt: "New question — click to edit",
        model_answer: "",
        display_order: maxOrder + 1,
      })
      .select(QUESTION_COLS)
      .single();
    if (error || !data) {
      toast.error(error?.message ?? "Could not add question.");
      return;
    }
    const q = data as unknown as QuestionRow;
    setQuestions((qs) => [...qs, { ...q, max_marks: Number(q.max_marks ?? 10) }]);
    setSelectedIds((s) => new Set(s).add(q.id));
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setQuestions((qs) => {
      const oldIdx = qs.findIndex((q) => q.id === active.id);
      const newIdx = qs.findIndex((q) => q.id === over.id);
      if (oldIdx < 0 || newIdx < 0) return qs;
      const next = arrayMove(qs, oldIdx, newIdx).map((q, i) => ({
        ...q,
        display_order: i + 1,
      }));
      void Promise.all(
        next.map((q) =>
          supabase
            .from("questions")
            .update({ display_order: q.display_order })
            .eq("id", q.id),
        ),
      ).catch((e) => toast.error(e instanceof Error ? e.message : "Reorder failed"));
      return next;
    });
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const toggleSelect = (id: string) =>
    setSelectedIds((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const grouped = useMemo(() => {
    const g: Record<Difficulty, QuestionRow[]> = { easy: [], medium: [], hard: [] };
    questions.forEach((q) => g[q.difficulty].push(q));
    return g;
  }, [questions]);

  const publishTest = async () => {
    if (!classroomId) return;
    if (testTitle.trim().length < 2) {
      toast.error("Give the test a title.");
      return;
    }
    const ids = Array.from(selectedIds);
    if (ids.length < perStudent) {
      toast.error(
        `Pool (${ids.length}) must be at least the per-student count (${perStudent}).`
      );
      return;
    }
    setPublishing(true);
    // Apply uniform marks across selected questions for this test pool.
    if (marksPerQuestion > 0) {
      await supabase
        .from("questions")
        .update({ max_marks: marksPerQuestion })
        .in("id", ids);
    }
    const totalMarks = perStudent * marksPerQuestion;
    const { error } = await supabase.from("tests").insert({
      classroom_id: classroomId,
      title: testTitle.trim(),
      description: testDesc.trim() || null,
      pool_question_ids: ids,
      questions_per_student: perStudent,
      duration_minutes: duration,
      total_marks: totalMarks,
      status: "published",
    });
    setPublishing(false);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Test published — students can now join the queue.");
      setWizardStep(0);
      setTestTitle("");
      setTestDesc("");
      await reloadQuestions(classroomId);
    }
  };

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">AI question studio</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
            Syllabus → questions → publish
          </h1>
        </div>
        <select
          value={classroomId}
          onChange={(e) => setClassroomId(e.target.value)}
          className="px-4 py-2.5 rounded-xl bg-background border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
        >
          {classrooms.length === 0 && <option value="">No classrooms</option>}
          {classrooms.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.code})
            </option>
          ))}
        </select>
      </header>

      {classrooms.length === 0 ? (
        <div className="rounded-3xl bg-background border border-border p-10 text-center text-sm text-muted-foreground">
          Create a classroom first from the Overview page.
        </div>
      ) : (
        <>
          {/* Syllabus input */}
          <div className="rounded-3xl bg-background border border-border p-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">
                Syllabus topics
              </label>
              <input
                value={topicsInput}
                onChange={(e) => setTopicsInput(e.target.value)}
                placeholder="e.g. Backpropagation, Recurrent Networks, Attention Mechanism"
                className="w-full px-4 py-3 rounded-xl bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
              />
              <p className="mt-1.5 text-xs text-muted-foreground">
                Separate topics with commas or new lines.
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">
                Additional notes (optional)
              </label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={4}
                placeholder="Focus areas, depth, year/semester context, examples to emphasize…"
                className="w-full px-4 py-3 rounded-xl bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm">
                <span className="text-muted-foreground">Generate</span>
                <input
                  type="number"
                  min={5}
                  max={60}
                  value={count}
                  onChange={(e) =>
                    setCount(Math.min(60, Math.max(5, Number(e.target.value) || 50)))
                  }
                  className="w-20 px-3 py-1.5 rounded-lg bg-surface border border-border text-sm"
                />
                <span className="text-muted-foreground">questions</span>
              </label>
              <button
                onClick={generate}
                disabled={generating}
                className="inline-flex items-center gap-2 text-sm font-medium px-5 py-2.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-60"
              >
                {generating ? (
                  <>
                    <span className="inline-block h-4 w-4 rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground animate-spin" />
                    Generating…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Generate questions
                  </>
                )}
              </button>
            </div>
          </div>

          {/* AI thinking / progress panel */}
          <AnimatePresence>
            {generating && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="rounded-3xl border border-border bg-gradient-to-br from-primary/5 via-background to-background p-6 overflow-hidden relative"
              >
                <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-primary to-transparent animate-pulse" />
                <div className="flex items-start gap-4">
                  <div className="relative">
                    <div className="h-10 w-10 rounded-2xl bg-primary/10 flex items-center justify-center">
                      <Sparkles className="h-5 w-5 text-primary animate-pulse" />
                    </div>
                    <span className="absolute -inset-1 rounded-2xl border border-primary/30 animate-ping" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold">AI is crafting your viva</p>
                    <ul className="mt-3 space-y-2 text-sm">
                      {[
                        "Analyzing syllabus topics…",
                        "Generating high-quality questions…",
                        "Structuring categorized output…",
                      ].map((label, i) => {
                        const state =
                          i < genPhase ? "done" : i === genPhase ? "active" : "idle";
                        return (
                          <li key={label} className="flex items-center gap-2">
                            <span
                              className={
                                "h-2 w-2 rounded-full " +
                                (state === "done"
                                  ? "bg-emerald-500"
                                  : state === "active"
                                  ? "bg-primary animate-pulse"
                                  : "bg-muted-foreground/30")
                              }
                            />
                            <span
                              className={
                                state === "idle"
                                  ? "text-muted-foreground"
                                  : "text-foreground"
                              }
                            >
                              {label}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                    {/* Skeleton question previews */}
                    <div className="mt-5 grid gap-2">
                      {[0, 1, 2].map((i) => (
                        <div
                          key={i}
                          className="h-10 rounded-xl bg-muted/40 animate-pulse"
                          style={{ animationDelay: `${i * 120}ms` }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Questions grouped by difficulty */}
          {loading ? (
            <div className="rounded-3xl bg-background border border-border p-10 text-center text-sm text-muted-foreground">
              Loading…
            </div>
          ) : questions.length === 0 ? (
            <div className="rounded-3xl bg-background border border-border p-12 text-center">
              <p className="text-sm text-muted-foreground">
                No questions yet. Enter syllabus topics above and click Generate.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {selectedIds.size}
                  </span>{" "}
                  of {questions.length} selected for the test pool
                </p>
                <button
                  onClick={() => {
                    if (selectedIds.size === 0) {
                      toast.error("Select at least one question for the pool.");
                      return;
                    }
                    if (!testTitle) setTestTitle("");
                    setPerStudent((p) => Math.min(p, selectedIds.size));
                    setWizardStep(1);
                  }}
                  className="text-sm font-medium px-4 py-2 rounded-xl bg-foreground text-primary-foreground hover:opacity-90"
                >
                  Proceed to next step →
                </button>
              </div>

              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={questions.map((q) => q.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {(["easy", "medium", "hard"] as Difficulty[]).map((diff) => (
                    <DifficultyGroup
                      key={diff}
                      difficulty={diff}
                      questions={grouped[diff]}
                      selectedIds={selectedIds}
                      onToggleSelect={toggleSelect}
                      onUpdate={updateQuestion}
                      onSave={saveQuestion}
                      onDelete={(id) => setConfirmDeleteQId(id)}
                      onAdd={() => addBlankQuestion(diff)}
                    />
                  ))}
                </SortableContext>
              </DndContext>
            </div>
          )}
        </>
      )}

      {/* Multi-step Publish Wizard */}
      <AnimatePresence>
        {wizardStep > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => !publishing && setWizardStep(0)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-background rounded-3xl border border-border shadow-elevated w-full max-w-xl p-6"
            >
              {/* Stepper */}
              <div className="flex items-center justify-between mb-5">
                <div className="flex items-center gap-2">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="flex items-center gap-2">
                      <div
                        className={`h-7 w-7 rounded-full flex items-center justify-center text-xs font-semibold ${
                          wizardStep >= n
                            ? "bg-foreground text-primary-foreground"
                            : "bg-secondary text-muted-foreground"
                        }`}
                      >
                        {n}
                      </div>
                      {n < 3 && (
                        <div
                          className={`h-px w-8 ${
                            wizardStep > n ? "bg-foreground" : "bg-border"
                          }`}
                        />
                      )}
                    </div>
                  ))}
                </div>
                <button
                  onClick={() => !publishing && setWizardStep(0)}
                  className="h-8 w-8 rounded-lg hover:bg-secondary flex items-center justify-center"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* STEP 1 — Basics */}
              {wizardStep === 1 && (
                <div className="space-y-4">
                  <div>
                    <h3 className="font-display text-xl font-semibold">Test details</h3>
                    <p className="text-xs text-muted-foreground mt-1">
                      Step 1 of 3 · Title and description
                    </p>
                  </div>
                  <input
                    autoFocus
                    value={testTitle}
                    onChange={(e) => setTestTitle(e.target.value)}
                    placeholder="Test title (e.g. Mid-term Viva — Neural Nets)"
                    className="w-full px-4 py-2.5 rounded-xl bg-surface border border-border text-sm"
                  />
                  <textarea
                    value={testDesc}
                    onChange={(e) => setTestDesc(e.target.value)}
                    placeholder="Description (optional)"
                    rows={3}
                    className="w-full px-4 py-2.5 rounded-xl bg-surface border border-border text-sm"
                  />
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      onClick={() => setWizardStep(0)}
                      className="text-sm font-medium px-4 py-2 rounded-xl text-muted-foreground hover:bg-secondary"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => {
                        if (testTitle.trim().length < 2) {
                          toast.error("Add a title first.");
                          return;
                        }
                        setWizardStep(2);
                      }}
                      className="text-sm font-medium px-5 py-2 rounded-xl bg-foreground text-primary-foreground hover:opacity-90"
                    >
                      Next: Configure →
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 2 — Configure */}
              {wizardStep === 2 && (
                <div className="space-y-4">
                  <div>
                    <h3 className="font-display text-xl font-semibold">Configure test</h3>
                    <p className="text-xs text-muted-foreground mt-1">
                      Step 2 of 3 · Marks, duration & question count
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="block text-xs text-muted-foreground mb-1">
                        Questions per student
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={selectedIds.size}
                        value={perStudent}
                        onChange={(e) =>
                          setPerStudent(
                            Math.max(1, Math.min(selectedIds.size, Number(e.target.value) || 1))
                          )
                        }
                        className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm"
                      />
                      <span className="text-[11px] text-muted-foreground mt-1 block">
                        Pool size: {selectedIds.size}
                      </span>
                    </label>
                    <label className="block">
                      <span className="block text-xs text-muted-foreground mb-1">
                        Marks per question
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={marksPerQuestion}
                        onChange={(e) =>
                          setMarksPerQuestion(Math.max(1, Number(e.target.value) || 10))
                        }
                        className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm"
                      />
                    </label>
                    <label className="block">
                      <span className="block text-xs text-muted-foreground mb-1">
                        Duration (minutes)
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={180}
                        value={duration}
                        onChange={(e) =>
                          setDuration(Math.max(1, Number(e.target.value) || 15))
                        }
                        className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm"
                      />
                    </label>
                    <div className="block">
                      <span className="block text-xs text-muted-foreground mb-1">
                        Total marks
                      </span>
                      <div className="px-3 py-2 rounded-lg bg-accent text-accent-foreground text-sm font-semibold">
                        {perStudent * marksPerQuestion}
                      </div>
                    </div>
                  </div>

                  {/* Difficulty distribution preview */}
                  <div className="rounded-xl bg-surface border border-border p-3">
                    <p className="text-xs text-muted-foreground mb-2">
                      Pool difficulty distribution
                    </p>
                    <div className="flex gap-2 text-xs">
                      {(["easy", "medium", "hard"] as Difficulty[]).map((d) => {
                        const n = questions.filter(
                          (q) => selectedIds.has(q.id) && q.difficulty === d
                        ).length;
                        const pct = selectedIds.size
                          ? Math.round((n / selectedIds.size) * 100)
                          : 0;
                        return (
                          <div
                            key={d}
                            className="flex-1 px-3 py-2 rounded-lg bg-background border border-border text-center"
                          >
                            <div className="font-semibold capitalize">{d}</div>
                            <div className="text-muted-foreground">
                              {n} ({pct}%)
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex justify-between gap-2 pt-2">
                    <button
                      onClick={() => setWizardStep(1)}
                      className="text-sm font-medium px-4 py-2 rounded-xl hover:bg-secondary"
                    >
                      ← Back
                    </button>
                    <button
                      onClick={() => {
                        if (perStudent > selectedIds.size) {
                          toast.error("Per-student count exceeds pool size.");
                          return;
                        }
                        setWizardStep(3);
                      }}
                      className="text-sm font-medium px-5 py-2 rounded-xl bg-foreground text-primary-foreground hover:opacity-90"
                    >
                      Next: Review →
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 3 — Summary + Publish */}
              {wizardStep === 3 && (
                <div className="space-y-4">
                  <div>
                    <h3 className="font-display text-xl font-semibold">Review & publish</h3>
                    <p className="text-xs text-muted-foreground mt-1">
                      Step 3 of 3 · Confirm and make visible to students
                    </p>
                  </div>
                  <div className="rounded-xl bg-surface border border-border divide-y divide-border">
                    {[
                      ["Title", testTitle],
                      ["Description", testDesc || "—"],
                      ["Pool size", `${selectedIds.size} questions`],
                      ["Per student", `${perStudent} questions`],
                      ["Marks / question", `${marksPerQuestion}`],
                      ["Total marks", `${perStudent * marksPerQuestion}`],
                      ["Duration", `${duration} minutes`],
                    ].map(([k, v]) => (
                      <div key={k} className="flex justify-between px-4 py-2.5 text-sm">
                        <span className="text-muted-foreground">{k}</span>
                        <span className="font-medium text-right max-w-xs truncate">{v}</span>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-xl bg-primary/5 border border-primary/20 p-3 text-xs text-muted-foreground">
                    Once published, students can join the queue. You'll approve each one
                    individually from the Live View.
                  </div>
                  <div className="flex justify-between gap-2 pt-2">
                    <button
                      onClick={() => setWizardStep(2)}
                      disabled={publishing}
                      className="text-sm font-medium px-4 py-2 rounded-xl hover:bg-secondary disabled:opacity-60"
                    >
                      ← Back
                    </button>
                    <button
                      onClick={publishTest}
                      disabled={publishing}
                      className="text-sm font-medium px-5 py-2 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-60"
                    >
                      {publishing ? "Publishing…" : "✅ Publish test"}
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={!!confirmDeleteQId}
        title="Delete this question?"
        description="This can't be undone."
        confirmLabel="Delete"
        destructive
        onCancel={() => setConfirmDeleteQId(null)}
        onConfirm={() => {
          const id = confirmDeleteQId;
          setConfirmDeleteQId(null);
          if (id) void performDeleteQuestion(id);
        }}
      />
    </div>
  );
}

function DifficultyGroup({
  difficulty,
  questions,
  selectedIds,
  onToggleSelect,
  onUpdate,
  onSave,
  onDelete,
  onAdd,
}: {
  difficulty: Difficulty;
  questions: QuestionRow[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onUpdate: (id: string, patch: Partial<QuestionRow>) => void;
  onSave: (q: QuestionRow) => void;
  onDelete: (id: string) => void;
  onAdd: () => void;
}) {
  const styles: Record<Difficulty, string> = {
    easy: "bg-success/15 text-success",
    medium: "bg-warning/20 text-warning-foreground",
    hard: "bg-destructive/15 text-destructive",
  };
  return (
    <div className="rounded-3xl bg-background border border-border overflow-hidden">
      <div className="px-6 py-4 border-b border-border flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span
            className={`text-xs uppercase tracking-wider font-semibold px-3 py-1 rounded-full ${styles[difficulty]}`}
          >
            {difficulty}
          </span>
          <span className="text-sm text-muted-foreground">
            {questions.length} question{questions.length === 1 ? "" : "s"}
          </span>
        </div>
        <button
          onClick={onAdd}
          className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-lg bg-secondary hover:bg-secondary/70"
        >
          <Plus className="h-3.5 w-3.5" /> Add
        </button>
      </div>
      {questions.length === 0 ? (
        <div className="px-6 py-8 text-center text-xs text-muted-foreground">
          No {difficulty} questions yet.
        </div>
      ) : (
        <div className="divide-y divide-border">
          {questions.map((q) => (
            <SortableQuestion
              key={q.id}
              q={q}
              selected={selectedIds.has(q.id)}
              onToggleSelect={() => onToggleSelect(q.id)}
              onChange={(patch) => onUpdate(q.id, patch)}
              onSave={() => onSave(q)}
              onDelete={() => onDelete(q.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function QuestionEditor({
  q,
  selected,
  onToggleSelect,
  onChange,
  onSave,
  onDelete,
}: {
  q: QuestionRow;
  selected: boolean;
  onToggleSelect: () => void;
  onChange: (patch: Partial<QuestionRow>) => void;
  onSave: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="px-6 py-4">
      <div className="flex items-start gap-3">
        <button
          onClick={onToggleSelect}
          className={`mt-1 h-5 w-5 rounded-md border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
            selected
              ? "bg-foreground border-foreground text-primary-foreground"
              : "border-border"
          }`}
          aria-label={selected ? "Remove from pool" : "Add to pool"}
        >
          {selected && (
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
              {q.topic || "—"}
            </span>
            <button
              onClick={() => setOpen((v) => !v)}
              className="ml-auto text-xs text-muted-foreground hover:text-foreground"
            >
              {open ? "Collapse" : "Edit"}
            </button>
            <button
              onClick={onDelete}
              className="text-xs text-destructive hover:bg-destructive/10 px-2 py-0.5 rounded"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="text-sm font-medium text-foreground">{q.prompt}</p>

          <AnimatePresence>
            {open && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="mt-4 space-y-3 overflow-hidden"
              >
                <textarea
                  value={q.prompt}
                  onChange={(e) => onChange({ prompt: e.target.value })}
                  rows={2}
                  placeholder="Question"
                  className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm"
                />
                <div className="grid grid-cols-2 gap-3">
                  <input
                    value={q.topic ?? ""}
                    onChange={(e) => onChange({ topic: e.target.value })}
                    placeholder="Topic"
                    className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm"
                  />
                  <select
                    value={q.difficulty}
                    onChange={(e) =>
                      onChange({ difficulty: e.target.value as Difficulty })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm"
                  >
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </select>
                </div>
                <textarea
                  value={q.model_answer ?? ""}
                  onChange={(e) => onChange({ model_answer: e.target.value })}
                  rows={2}
                  placeholder="Model answer"
                  className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm"
                />
                <div className="flex justify-end">
                  <button
                    onClick={onSave}
                    className="text-xs font-medium px-3 py-1.5 rounded-lg bg-foreground text-primary-foreground hover:opacity-90"
                  >
                    Save changes
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function SortableQuestion(props: {
  q: QuestionRow;
  selected: boolean;
  onToggleSelect: () => void;
  onChange: (patch: Partial<QuestionRow>) => void;
  onSave: () => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: props.q.id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
    zIndex: isDragging ? 20 : "auto",
  };
  return (
    <div ref={setNodeRef} style={style} className="relative bg-background">
      <div className="flex items-stretch">
        <button
          type="button"
          aria-label="Drag to reorder"
          className="px-1.5 flex items-center text-muted-foreground/60 hover:text-foreground hover:bg-secondary/60 cursor-grab active:cursor-grabbing touch-none"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="h-4 w-4" />
        </button>
        <div className="flex-1 min-w-0">
          <QuestionEditor
            q={props.q}
            selected={props.selected}
            onToggleSelect={props.onToggleSelect}
            onChange={props.onChange}
            onSave={props.onSave}
            onDelete={props.onDelete}
          />
        </div>
      </div>
    </div>
  );
}
