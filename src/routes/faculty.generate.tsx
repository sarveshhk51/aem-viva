import { createFileRoute } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Trash2, GripVertical } from "lucide-react";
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
import {
  parseDocumentFn,
  generateQuestionsFn,
} from "@/server/documents.functions";
import { ConfirmDialog } from "@/components/ConfirmDialog";

export const Route = createFileRoute("/faculty/generate")({
  component: GeneratePage,
});

type Difficulty = "easy" | "medium" | "hard";
type QType = "mcq" | "descriptive";
type DocStatus = "uploaded" | "parsing" | "parsed" | "failed";

interface Classroom {
  id: string;
  name: string;
  code: string;
}

interface SourceDoc {
  id: string;
  classroom_id: string;
  file_name: string;
  mime_type: string | null;
  status: DocStatus;
  parsed_text: string | null;
  error_message: string | null;
  created_at: string;
}

interface QuestionRow {
  id: string;
  classroom_id: string;
  source_document_id: string | null;
  type: QType;
  difficulty: Difficulty;
  topic: string | null;
  prompt: string;
  options: string[] | null;
  correct_option_index: number | null;
  model_answer: string | null;
  max_marks: number;
  display_order: number;
}

const ACCEPT =
  ".pdf,.pptx,.docx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_SIZE_MB = 25;

const QUESTION_COLS =
  "id,classroom_id,source_document_id,type,difficulty,topic,prompt,options,correct_option_index,model_answer,max_marks,display_order";

function GeneratePage() {
  const { user } = useAuth();
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [classroomId, setClassroomId] = useState<string>("");
  const [docs, setDocs] = useState<SourceDoc[]>([]);
  const [activeDoc, setActiveDoc] = useState<SourceDoc | null>(null);
  const [questions, setQuestions] = useState<QuestionRow[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
    fileName: string;
    phase: "reading" | "extracting" | "saving";
  } | null>(null);
  const [generating, setGenerating] = useState(false);
  const [editText, setEditText] = useState("");
  const [viewMode, setViewMode] = useState<"single" | "combined">("single");
  const [filterTopic, setFilterTopic] = useState<string>("all");
  const [filterDiff, setFilterDiff] = useState<string>("all");

  // Confirm dialogs (replace native confirm())
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(null);
  const [confirmDeleteQId, setConfirmDeleteQId] = useState<string | null>(null);

  // Publish form
  const [showPublish, setShowPublish] = useState(false);
  const [testTitle, setTestTitle] = useState("");
  const [testDesc, setTestDesc] = useState("");
  const [perStudent, setPerStudent] = useState(10);
  const [duration, setDuration] = useState(15);
  const [proctorFps, setProctorFps] = useState(0.5);
  const [proctorResize, setProctorResize] = useState(416);
  const [proctorConfidence, setProctorConfidence] = useState(0.5);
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

  // Load docs for classroom
  const reloadDocs = useCallback(async (cid: string) => {
    setLoadingDocs(true);
    const { data } = await supabase
      .from("source_documents")
      .select(
        "id,classroom_id,file_name,mime_type,status,parsed_text,error_message,created_at"
      )
      .eq("classroom_id", cid)
      .order("created_at", { ascending: false });
    setDocs((data as SourceDoc[]) ?? []);
    setLoadingDocs(false);
  }, []);

  useEffect(() => {
    if (!classroomId) return;
    void reloadDocs(classroomId);
  }, [classroomId, reloadDocs]);

  // Load questions for active doc
  useEffect(() => {
    if (!activeDoc) {
      setQuestions([]);
      return;
    }
    setEditText(activeDoc.parsed_text ?? "");
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("questions")
        .select(QUESTION_COLS)
        .eq("source_document_id", activeDoc.id)
        .order("display_order", { ascending: true })
        .order("created_at", { ascending: true });
      if (cancelled) return;
      const rows = ((data ?? []) as unknown[]).map((r) => {
        const row = r as Omit<QuestionRow, "options" | "max_marks" | "display_order"> & {
          options: unknown;
          max_marks: number | string | null;
          display_order: number | string | null;
        };
        return {
          ...row,
          options: Array.isArray(row.options) ? (row.options as string[]) : null,
          max_marks: row.max_marks == null ? 10 : Number(row.max_marks),
          display_order: row.display_order == null ? 0 : Number(row.display_order),
        } as QuestionRow;
      });
      setQuestions(rows);
      setSelectedIds(new Set(rows.map((q) => q.id)));
    })();
    return () => {
      cancelled = true;
    };
  }, [activeDoc]);

  // Read a File as base64 (no data URL prefix). Uses FileReader so we don't
  // block the main thread loading huge files into a string manually.
  const fileToBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onerror = () => reject(new Error("Failed to read file"));
      r.onload = () => {
        const result = String(r.result ?? "");
        const idx = result.indexOf(",");
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      r.readAsDataURL(file);
    });

  // Stream-style upload: send bytes directly to the server function which
  // parses in-memory and never persists the original file.
  const processFile = async (
    file: File,
    index: number,
    total: number,
  ): Promise<void> => {
    if (!user || !classroomId) return;
    if (file.size === 0) {
      toast.error(`${file.name}: file is empty.`);
      return;
    }
    if (file.size > MAX_SIZE_MB * 1024 * 1024) {
      toast.error(`${file.name}: file too large (max ${MAX_SIZE_MB}MB).`);
      return;
    }
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".ppt") && !lower.endsWith(".pptx")) {
      toast.error(`${file.name}: legacy .ppt unsupported — re-save as .pptx.`);
      return;
    }
    if (lower.endsWith(".doc") && !lower.endsWith(".docx")) {
      toast.error(`${file.name}: legacy .doc unsupported — re-save as .docx.`);
      return;
    }
    if (
      !lower.endsWith(".pdf") &&
      !lower.endsWith(".pptx") &&
      !lower.endsWith(".docx")
    ) {
      toast.error(`${file.name}: please upload a PDF, PPTX, or DOCX file.`);
      return;
    }

    setUploadProgress({ current: index, total, fileName: file.name, phase: "reading" });
    let fileBase64: string;
    try {
      fileBase64 = await fileToBase64(file);
    } catch {
      toast.error(`${file.name}: could not read file.`);
      return;
    }

    setUploadProgress({ current: index, total, fileName: file.name, phase: "extracting" });
    const args = {
      classroomId,
      fileName: file.name,
      mimeType: file.type || null,
      fileBase64,
      sizeBytes: file.size,
    };
    const extractError = (err: unknown): string => {
      if (!err) return "Parsing failed. Please try a different file.";
      if (err instanceof Error) return err.message || "Parsing failed.";
      if (typeof err === "string") return err;
      if (typeof err === "object") {
        const o = err as { message?: unknown; error?: unknown };
        if (typeof o.message === "string" && o.message) return o.message;
        if (typeof o.error === "string" && o.error) return o.error;
      }
      return "Parsing failed. Please try a different file.";
    };
    let result = await parseDocumentFn({ data: args }).catch((err) => ({
      ok: false as const,
      error: extractError(err),
    }));
    if (!result.ok) {
      // single retry on transient failure
      await new Promise((r) => setTimeout(r, 600));
      result = await parseDocumentFn({ data: args }).catch((err) => ({
        ok: false as const,
        error: extractError(err),
      }));
    }

    setUploadProgress({ current: index, total, fileName: file.name, phase: "saving" });
    if (!result.ok) {
      toast.error(`${file.name}: ${result.error || "Parsing failed."}`);
      return;
    }
    toast.success(`${file.name}: extracted ${result.text.length.toLocaleString()} chars from ${result.pageCount} page(s).`);
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0 || !user || !classroomId) return;

    try {
      for (let i = 0; i < files.length; i++) {
        await processFile(files[i], i + 1, files.length);
      }
      await reloadDocs(classroomId);
      // Auto-open the most recent parsed doc
      const { data: latest } = await supabase
        .from("source_documents")
        .select(
          "id,classroom_id,file_name,mime_type,status,parsed_text,error_message,created_at",
        )
        .eq("classroom_id", classroomId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (latest) setActiveDoc(latest as SourceDoc);
    } finally {
      setUploadProgress(null);
    }
  };

  const generate = async () => {
    if (!classroomId) return;
    if ((editText?.trim().length ?? 0) < 200) {
      toast.error("Need at least 200 characters of source text.");
      return;
    }
    // In combined mode, attach generated questions to the most recent parsed doc.
    const targetDoc =
      viewMode === "combined"
        ? docs.find((d) => d.status === "parsed" && d.parsed_text)
        : activeDoc;
    if (!targetDoc) {
      toast.error("Select a parsed document first.");
      return;
    }
    setGenerating(true);
    try {
      const res = await generateQuestionsFn({
        data: {
          classroomId,
          documentId: targetDoc.id,
          sourceText: editText,
          count: 50,
        },
      });
      if (!res.ok) {
        toast.error(res.error);
      } else {
        toast.success(`Generated ${res.insertedCount} questions.`);
        // reload
        const { data } = await supabase
          .from("questions")
          .select(QUESTION_COLS)
          .eq("source_document_id", targetDoc.id)
          .order("display_order", { ascending: true })
          .order("created_at", { ascending: true });
        const rows = ((data ?? []) as unknown[]).map((r) => {
          const row = r as Omit<QuestionRow, "options" | "max_marks" | "display_order"> & {
            options: unknown;
            max_marks: number | string | null;
            display_order: number | string | null;
          };
          return {
            ...row,
            options: Array.isArray(row.options)
              ? (row.options as string[])
              : null,
            max_marks: row.max_marks == null ? 10 : Number(row.max_marks),
            display_order: row.display_order == null ? 0 : Number(row.display_order),
          } as QuestionRow;
        });
        setQuestions(rows);
        setSelectedIds(new Set(rows.map((q) => q.id)));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Generation failed");
    } finally {
      setGenerating(false);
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
        options: q.options,
        correct_option_index: q.correct_option_index,
        model_answer: q.model_answer,
        max_marks: q.max_marks,
      })
      .eq("id", q.id);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Saved.");
    }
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

  const performDeleteDocument = async (doc: SourceDoc) => {
    // Questions reference the doc (no cascade) — clear them first.
    await supabase.from("questions").delete().eq("source_document_id", doc.id);
    const { error } = await supabase
      .from("source_documents")
      .delete()
      .eq("id", doc.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    setDocs((d) => d.filter((x) => x.id !== doc.id));
    if (activeDoc?.id === doc.id) setActiveDoc(null);
    toast.success("Document deleted.");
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
      // Persist new ordering (fire-and-forget; UI already reflects it)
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

  const topics = useMemo(() => {
    const s = new Set<string>();
    questions.forEach((q) => q.topic && s.add(q.topic));
    return Array.from(s);
  }, [questions]);

  // Combined text from all parsed documents, with filename headers.
  // Deleting a doc naturally removes only its segment because this is derived.
  const combinedText = useMemo(() => {
    return docs
      .filter((d) => d.status === "parsed" && d.parsed_text)
      .map(
        (d) =>
          `===== ${d.file_name} =====\n${(d.parsed_text ?? "").trim()}`,
      )
      .join("\n\n");
  }, [docs]);

  const combinedDocCount = useMemo(
    () => docs.filter((d) => d.status === "parsed" && d.parsed_text).length,
    [docs],
  );

  const filtered = useMemo(
    () =>
      questions.filter(
        (q) =>
          (filterTopic === "all" || q.topic === filterTopic) &&
          (filterDiff === "all" || q.difficulty === filterDiff)
      ),
    [questions, filterTopic, filterDiff]
  );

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
    const { error } = await supabase.from("tests").insert({
      classroom_id: classroomId,
      title: testTitle.trim(),
      description: testDesc.trim() || null,
      pool_question_ids: ids,
      questions_per_student: perStudent,
      duration_minutes: duration,
      proctor_fps: proctorFps,
      proctor_resize: proctorResize,
      proctor_confidence: proctorConfidence,
      status: "published",
    });
    setPublishing(false);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Test published.");
      setShowPublish(false);
      setTestTitle("");
      setTestDesc("");
    }
  };

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">AI question studio</p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight">
            Upload, generate, publish
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={classroomId}
            onChange={(e) => {
              setClassroomId(e.target.value);
              setActiveDoc(null);
            }}
            className="px-4 py-2.5 rounded-xl bg-background border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
          >
            {classrooms.length === 0 && <option value="">No classrooms</option>}
            {classrooms.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 cursor-pointer">
            <input
              type="file"
              multiple
              className="hidden"
              accept={ACCEPT}
              onChange={onFile}
              disabled={!!uploadProgress || !classroomId}
            />
            {uploadProgress
              ? `Processing ${uploadProgress.current}/${uploadProgress.total}…`
              : "+ Upload PDF / PPTX / DOCX"}
          </label>
        </div>
      </header>

      {classrooms.length === 0 ? (
        <div className="rounded-3xl bg-background border border-border p-10 text-center text-sm text-muted-foreground">
          Create a classroom first from the Overview page.
        </div>
      ) : (
        <div className="grid lg:grid-cols-[280px_minmax(0,1fr)] gap-6">
          {/* Document list */}
          <aside className="rounded-3xl bg-background border border-border overflow-hidden">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold">Documents</h2>
              <span className="text-xs text-muted-foreground">{docs.length}</span>
            </div>
            {loadingDocs ? (
              <div className="px-4 py-6 text-xs text-muted-foreground">Loading…</div>
            ) : docs.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                No documents yet. Upload to begin.
              </div>
            ) : (
              <div className="divide-y divide-border max-h-[60vh] overflow-y-auto">
                {/* Combined view entry */}
                {combinedDocCount > 0 && (
                  <button
                    onClick={() => {
                      setViewMode("combined");
                      setActiveDoc(null);
                      setEditText(combinedText);
                    }}
                    className={`w-full text-left px-4 py-3 hover:bg-secondary/50 transition-colors ${
                      viewMode === "combined" ? "bg-secondary" : ""
                    }`}
                  >
                    <div className="text-sm font-medium truncate flex items-center gap-2">
                      <span className="inline-block h-2 w-2 rounded-full bg-primary" />
                      All documents
                    </div>
                    <div className="mt-1 text-[10px] text-muted-foreground">
                      Combined text · {combinedDocCount} file{combinedDocCount === 1 ? "" : "s"} ·{" "}
                      {combinedText.length.toLocaleString()} chars
                    </div>
                  </button>
                )}
                {docs.map((d) => (
                  <div
                    key={d.id}
                    className={`group flex items-center gap-1 px-2 hover:bg-secondary/50 transition-colors ${
                      viewMode === "single" && activeDoc?.id === d.id ? "bg-secondary" : ""
                    }`}
                  >
                    <button
                      onClick={() => {
                        setViewMode("single");
                        setActiveDoc(d);
                      }}
                      className="flex-1 min-w-0 text-left px-2 py-3"
                    >
                      <div className="text-sm font-medium truncate">
                        {d.file_name}
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <StatusPill status={d.status} />
                        <span className="text-[10px] text-muted-foreground">
                          {timeAgo(d.created_at)}
                        </span>
                        {d.parsed_text && (
                          <span className="text-[10px] text-muted-foreground">
                            · {d.parsed_text.length.toLocaleString()} chars
                          </span>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteDocId(d.id);
                      }}
                      className="opacity-0 group-hover:opacity-100 h-8 w-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-all"
                      aria-label="Delete document"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </aside>

          {/* Editor / generator */}
          <section className="space-y-6 min-w-0">
            {viewMode === "combined" ? (
              <div className="rounded-3xl bg-background border border-border p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display font-semibold flex items-center gap-2">
                      <span className="inline-block h-2 w-2 rounded-full bg-primary" />
                      Combined source text
                    </h2>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Aggregated from {combinedDocCount} parsed file
                      {combinedDocCount === 1 ? "" : "s"} · deleting any file
                      removes only its segment.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditText(combinedText)}
                      className="text-xs font-medium px-3 py-1.5 rounded-lg bg-secondary hover:bg-secondary/70 text-secondary-foreground"
                    >
                      Reset to combined
                    </button>
                    <button
                      onClick={generate}
                      disabled={generating || combinedDocCount === 0}
                      className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-60"
                    >
                      {generating ? "Generating…" : "✨ Generate 50 questions"}
                    </button>
                  </div>
                </div>

                {combinedDocCount === 0 ? (
                  <div className="text-sm text-muted-foreground py-8 text-center">
                    No parsed documents yet. Upload PDF, PPTX, or DOCX files.
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {docs
                        .filter((d) => d.status === "parsed" && d.parsed_text)
                        .map((d) => (
                          <span
                            key={d.id}
                            className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-secondary text-secondary-foreground"
                          >
                            <span className="truncate max-w-[180px]">{d.file_name}</span>
                            <span className="text-muted-foreground">
                              {(d.parsed_text ?? "").length.toLocaleString()}
                            </span>
                          </span>
                        ))}
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-muted-foreground mb-2">
                        Combined extracted text (editable — refine before generating)
                      </label>
                      <textarea
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        rows={16}
                        placeholder="Combined text will appear here…"
                        className="w-full px-4 py-3 rounded-xl bg-surface border border-border text-sm font-mono leading-relaxed focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                      />
                      <div className="mt-1.5 text-xs text-muted-foreground">
                        {editText.length.toLocaleString()} characters
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : !activeDoc ? (
              <div className="rounded-3xl bg-background border border-border p-12 text-center">
                <div className="mx-auto h-14 w-14 rounded-2xl bg-accent text-accent-foreground flex items-center justify-center mb-4">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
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
                  Upload study material to begin
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  PDF, PPTX, or DOCX · we extract the text on the server, then
                  generate ~50 questions with AI.
                </p>
              </div>
            ) : (
              <>
                <div className="rounded-3xl bg-background border border-border p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="font-display font-semibold truncate">
                        {activeDoc.file_name}
                      </h2>
                      <div className="mt-1 flex items-center gap-2 flex-wrap">
                        <StatusPill status={activeDoc.status} />
                        <span className="text-[11px] text-muted-foreground">
                          {(activeDoc.parsed_text ?? "").length.toLocaleString()} chars
                        </span>
                        {activeDoc.error_message && (
                          <span className="text-xs text-destructive">
                            {activeDoc.error_message}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      onClick={generate}
                      disabled={
                        generating ||
                        activeDoc.status === "parsing" ||
                        activeDoc.status === "failed"
                      }
                      className="inline-flex items-center gap-2 text-sm font-medium px-5 py-2.5 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-60"
                    >
                      {generating ? (
                        <>
                          <span className="inline-block h-4 w-4 rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground animate-spin" />
                          Generating…
                        </>
                      ) : (
                        <>✨ Generate 50 questions</>
                      )}
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-2">
                      Extracted source text from{" "}
                      <span className="font-semibold text-foreground">
                        {activeDoc.file_name}
                      </span>{" "}
                      (editable — refine before generating)
                    </label>
                    <textarea
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      rows={10}
                      placeholder="Parsed text will appear here…"
                      className="w-full px-4 py-3 rounded-xl bg-surface border border-border text-sm font-mono leading-relaxed focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                    />
                    <div className="mt-1.5 text-xs text-muted-foreground">
                      {editText.length.toLocaleString()} characters
                    </div>
                  </div>
                </div>

                {/* Questions */}
                {questions.length > 0 && (
                  <div className="rounded-3xl bg-background border border-border overflow-hidden">
                    <div className="px-6 py-4 border-b border-border flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-display font-semibold">
                          Question pool
                        </h2>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          <span className="font-medium text-foreground">
                            {selectedIds.size}
                          </span>{" "}
                          of {questions.length} selected for the test pool
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={filterTopic}
                          onChange={(e) => setFilterTopic(e.target.value)}
                          className="text-xs px-3 py-2 rounded-lg bg-surface border border-border"
                        >
                          <option value="all">All topics</option>
                          {topics.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                        <select
                          value={filterDiff}
                          onChange={(e) => setFilterDiff(e.target.value)}
                          className="text-xs px-3 py-2 rounded-lg bg-surface border border-border"
                        >
                          <option value="all">All difficulty</option>
                          <option value="easy">Easy</option>
                          <option value="medium">Medium</option>
                          <option value="hard">Hard</option>
                        </select>
                        <button
                          onClick={() => setShowPublish(true)}
                          className="text-sm font-medium px-4 py-2 rounded-xl bg-foreground text-primary-foreground hover:opacity-90"
                        >
                          Publish test →
                        </button>
                      </div>
                    </div>

                    <DndContext
                      sensors={sensors}
                      collisionDetection={closestCenter}
                      onDragEnd={handleDragEnd}
                    >
                      <SortableContext
                        items={filtered.map((q) => q.id)}
                        strategy={verticalListSortingStrategy}
                      >
                        <div className="divide-y divide-border">
                          {filtered.map((q) => (
                            <SortableQuestion
                              key={q.id}
                              q={q}
                              selected={selectedIds.has(q.id)}
                              onToggleSelect={() => toggleSelect(q.id)}
                              onChange={(patch: Partial<QuestionRow>) =>
                                updateQuestion(q.id, patch)
                              }
                              onSave={() => saveQuestion(q)}
                              onDelete={() => setConfirmDeleteQId(q.id)}
                            />
                          ))}
                        </div>
                      </SortableContext>
                    </DndContext>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {/* Publish wizard */}
      <AnimatePresence>
        {showPublish && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-foreground/40 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setShowPublish(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-3xl bg-background border border-border p-6 shadow-elevated"
            >
              <h3 className="font-display text-xl font-semibold tracking-tight">
                Publish test
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Each student receives a unique randomized subset.
              </p>
              <div className="mt-5 space-y-4">
                <div>
                  <label className="block text-xs font-medium mb-1.5">
                    Title
                  </label>
                  <input
                    value={testTitle}
                    onChange={(e) => setTestTitle(e.target.value)}
                    placeholder="e.g. Neural Networks · Viva 01"
                    className="w-full px-4 py-2.5 rounded-xl bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5">
                    Description (optional)
                  </label>
                  <input
                    value={testDesc}
                    onChange={(e) => setTestDesc(e.target.value)}
                    placeholder="Short description"
                    className="w-full px-4 py-2.5 rounded-xl bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1.5">
                      Pool size
                    </label>
                    <div className="px-4 py-2.5 rounded-xl bg-secondary text-sm font-mono">
                      {selectedIds.size} questions
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1.5">
                      Per student
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={perStudent}
                      onChange={(e) =>
                        setPerStudent(
                          Math.min(50, Math.max(1, Number(e.target.value) || 1))
                        )
                      }
                      className="w-full px-4 py-2.5 rounded-xl bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-xs font-medium mb-1.5">
                      Duration (minutes)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={duration}
                      onChange={(e) =>
                        setDuration(
                          Math.min(
                            180,
                            Math.max(1, Number(e.target.value) || 1)
                          )
                        )
                      }
                      className="w-full px-4 py-2.5 rounded-xl bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                    />
                  </div>
                </div>

                <div className="rounded-2xl border border-border p-3 space-y-2.5 bg-secondary/40">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">Proctor sampling</span>
                    <span className="text-[10px] text-muted-foreground font-mono">
                      {proctorFps} fps · {proctorResize}px · {proctorConfidence.toFixed(2)}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="block">
                      <span className="block text-[10px] text-muted-foreground mb-1">FPS</span>
                      <input type="number" min={0.2} max={2} step={0.1}
                        value={proctorFps}
                        onChange={(e) => setProctorFps(Math.min(2, Math.max(0.2, Number(e.target.value) || 0.5)))}
                        className="w-full px-2 py-1.5 rounded-lg bg-background border border-border text-xs"
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[10px] text-muted-foreground mb-1">Resize</span>
                      <input type="number" min={224} max={640} step={32}
                        value={proctorResize}
                        onChange={(e) => setProctorResize(Math.min(640, Math.max(224, Number(e.target.value) || 416)))}
                        className="w-full px-2 py-1.5 rounded-lg bg-background border border-border text-xs"
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[10px] text-muted-foreground mb-1">Confidence</span>
                      <input type="number" min={0.3} max={0.9} step={0.05}
                        value={proctorConfidence}
                        onChange={(e) => setProctorConfidence(Math.min(0.9, Math.max(0.3, Number(e.target.value) || 0.5)))}
                        className="w-full px-2 py-1.5 rounded-lg bg-background border border-border text-xs"
                      />
                    </label>
                  </div>
                </div>
              </div>
              <div className="mt-6 flex justify-end gap-2">
                <button
                  onClick={() => setShowPublish(false)}
                  className="text-sm font-medium px-4 py-2 rounded-xl text-muted-foreground hover:text-foreground hover:bg-secondary"
                >
                  Cancel
                </button>
                <button
                  onClick={publishTest}
                  disabled={publishing}
                  className="text-sm font-medium px-4 py-2 rounded-xl bg-foreground text-primary-foreground hover:opacity-90 disabled:opacity-60"
                >
                  {publishing ? "Publishing…" : "Publish to classroom"}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Confirm: delete document */}
      <ConfirmDialog
        open={!!confirmDeleteDocId}
        title="Delete this document?"
        description="The extracted text and all generated questions will be permanently removed."
        confirmLabel="Delete"
        destructive
        onCancel={() => setConfirmDeleteDocId(null)}
        onConfirm={() => {
          const id = confirmDeleteDocId;
          setConfirmDeleteDocId(null);
          const doc = docs.find((x) => x.id === id);
          if (doc) void performDeleteDocument(doc);
        }}
      />

      {/* Confirm: delete question */}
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

      {/* Upload / extracting overlay */}
      <AnimatePresence>
        {uploadProgress && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="fixed bottom-6 right-6 z-40 rounded-2xl bg-background border border-border shadow-elevated p-4 w-80"
          >
            <div className="flex items-center gap-3">
              <span className="inline-block h-5 w-5 rounded-full border-2 border-foreground/20 border-t-foreground animate-spin" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium truncate">
                  {uploadProgress.fileName}
                </div>
                <div className="text-xs text-muted-foreground capitalize">
                  {uploadProgress.phase === "reading" && "Reading file…"}
                  {uploadProgress.phase === "extracting" && "Extracting text…"}
                  {uploadProgress.phase === "saving" && "Saving extracted text…"}
                  {" · "}
                  {uploadProgress.current}/{uploadProgress.total}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function StatusPill({ status }: { status: DocStatus }) {
  const styles: Record<DocStatus, string> = {
    uploaded: "bg-secondary text-muted-foreground",
    parsing: "bg-warning/20 text-warning-foreground",
    parsed: "bg-success/15 text-success",
    failed: "bg-destructive/15 text-destructive",
  };
  return (
    <span
      className={`text-[10px] uppercase tracking-wide font-semibold px-2 py-0.5 rounded-full ${styles[status]}`}
    >
      {status}
    </span>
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
  const diffStyles: Record<Difficulty, string> = {
    easy: "bg-success/15 text-success",
    medium: "bg-warning/20 text-warning-foreground",
    hard: "bg-destructive/15 text-destructive",
  };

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
              {q.topic ?? "—"}
            </span>
            <span
              className={`text-xs font-medium px-2 py-0.5 rounded-full ${diffStyles[q.difficulty]}`}
            >
              {q.difficulty}
            </span>
            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-secondary text-muted-foreground uppercase tracking-wide">
              {q.type}
            </span>
            <button
              onClick={() => setOpen((v) => !v)}
              className="ml-auto text-xs text-muted-foreground hover:text-foreground"
            >
              {open ? "Collapse" : "Edit"}
            </button>
          </div>
          <p className="text-sm font-medium text-foreground">{q.prompt}</p>

          {open && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              className="mt-4 space-y-3"
            >
              <div>
                <label className="block text-xs font-medium mb-1.5">
                  Question
                </label>
                <textarea
                  value={q.prompt}
                  onChange={(e) => onChange({ prompt: e.target.value })}
                  rows={2}
                  className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1.5">
                    Topic
                  </label>
                  <input
                    value={q.topic ?? ""}
                    onChange={(e) => onChange({ topic: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5">
                    Difficulty
                  </label>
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
              </div>

              {q.type === "mcq" && q.options && (
                <div>
                  <label className="block text-xs font-medium mb-1.5">
                    Options (mark correct)
                  </label>
                  <div className="space-y-2">
                    {q.options.map((o, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <button
                          onClick={() => onChange({ correct_option_index: i })}
                          className={`h-7 w-7 rounded-lg flex items-center justify-center text-xs font-mono font-semibold flex-shrink-0 ${
                            q.correct_option_index === i
                              ? "bg-success text-success-foreground"
                              : "bg-secondary text-foreground"
                          }`}
                        >
                          {String.fromCharCode(65 + i)}
                        </button>
                        <input
                          value={o}
                          onChange={(e) => {
                            const next = [...(q.options ?? [])];
                            next[i] = e.target.value;
                            onChange({ options: next });
                          }}
                          className="flex-1 px-3 py-2 rounded-lg bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-[1fr_120px] gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1.5">
                    Model answer
                  </label>
                  <textarea
                    value={q.model_answer ?? ""}
                    onChange={(e) => onChange({ model_answer: e.target.value })}
                    rows={2}
                    className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5">
                    Max marks
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    step={1}
                    value={q.max_marks}
                    onChange={(e) =>
                      onChange({
                        max_marks: Math.max(
                          1,
                          Math.min(100, Number(e.target.value) || 1)
                        ),
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  onClick={onDelete}
                  className="text-xs font-medium px-3 py-1.5 rounded-lg text-destructive hover:bg-destructive/10"
                >
                  Delete
                </button>
                <button
                  onClick={onSave}
                  className="text-xs font-medium px-3 py-1.5 rounded-lg bg-foreground text-primary-foreground hover:opacity-90"
                >
                  Save changes
                </button>
              </div>
            </motion.div>
          )}
        </div>
      </div>
    </div>
  );
}

interface SortableQuestionProps {
  q: QuestionRow;
  selected: boolean;
  onToggleSelect: () => void;
  onChange: (patch: Partial<QuestionRow>) => void;
  onSave: () => void;
  onDelete: () => void;
}

function SortableQuestion(props: SortableQuestionProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: props.q.id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
    zIndex: isDragging ? 20 : "auto",
    boxShadow: isDragging ? "var(--shadow-elevated, 0 12px 32px rgba(0,0,0,0.18))" : undefined,
  };
  return (
    <div ref={setNodeRef} style={style} className="relative bg-background">
      <div className="flex items-stretch">
        <button
          type="button"
          aria-label="Drag to reorder"
          className="px-1.5 flex items-center text-muted-foreground/60 hover:text-foreground hover:bg-secondary/60 transition-colors cursor-grab active:cursor-grabbing touch-none focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-l-xl"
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
