/**
 * Server functions: syllabus → AI questions, answer evaluation, snapshot vision.
 * No file uploads, no document parsing — questions are generated purely from
 * faculty-supplied syllabus topics + optional notes.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  generateQuestionsFromSyllabus,
  evaluateAnswer,
  analyzeSnapshot,
} from "./ai.server";

function safeFail(scope: string, err: unknown, userMessage: string): never {
  console.error(`[${scope}]`, err);
  throw new Error(userMessage);
}

async function requireFacultyRole(userId: string): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (error) safeFail("requireFacultyRole", error, "Authorization check failed");
  const roles = (data ?? []).map((r: { role: string }) => r.role);
  if (!roles.includes("faculty") && !roles.includes("admin")) {
    throw new Error("Faculty role required");
  }
}

/* =====================================================================
 * Generate questions from syllabus topics + notes (no document required).
 * ===================================================================== */
export const generateQuestionsFromSyllabusFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      classroomId: string;
      topics: string[];
      notes?: string;
      count?: number;
    }) => {
      if (!d?.classroomId) throw new Error("classroomId is required");
      if (!Array.isArray(d.topics) || d.topics.length === 0)
        throw new Error("At least one syllabus topic is required");
      if (d.topics.length > 40)
        throw new Error("Too many topics (max 40)");
      const cleaned = d.topics
        .map((t) => String(t ?? "").trim())
        .filter((t) => t.length > 0 && t.length <= 120);
      if (cleaned.length === 0) throw new Error("Topics cannot be empty");
      const notes = String(d.notes ?? "").slice(0, 4000);
      return {
        classroomId: d.classroomId,
        topics: cleaned,
        notes,
        count: Math.min(Math.max(d.count ?? 50, 5), 60),
      };
    }
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requireFacultyRole(userId);

    const { data: cls, error: clsErr } = await supabase
      .from("classrooms")
      .select("id")
      .eq("id", data.classroomId)
      .maybeSingle();
    if (clsErr) safeFail("generate.cls", clsErr, "Classroom lookup failed");
    if (!cls) throw new Error("Classroom not found or access denied");

    let questions;
    try {
      questions = await generateQuestionsFromSyllabus({
        topics: data.topics,
        notes: data.notes,
        count: data.count,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Generation failed";
      return { ok: false as const, error: msg };
    }
    if (questions.length === 0) {
      return { ok: false as const, error: "AI returned 0 questions." };
    }

    // Append after existing questions
    const { data: maxRow } = await supabaseAdmin
      .from("questions")
      .select("display_order")
      .eq("classroom_id", data.classroomId)
      .order("display_order", { ascending: false })
      .limit(1)
      .maybeSingle();
    const startOrder = (maxRow?.display_order ?? 0) + 1;

    const rows = questions.map((q, i) => ({
      classroom_id: data.classroomId,
      created_by: userId,
      type: "descriptive" as const,
      difficulty: q.difficulty,
      topic: q.topic,
      prompt: q.prompt,
      options: null,
      correct_option_index: null,
      model_answer: q.model_answer,
      display_order: startOrder + i,
    }));

    const { data: inserted, error: insErr } = await supabaseAdmin
      .from("questions")
      .insert(rows)
      .select("id");
    if (insErr) return { ok: false as const, error: insErr.message };
    return { ok: true as const, insertedCount: inserted?.length ?? 0 };
  });

/* =====================================================================
 * Evaluate a student's spoken answer for ONE attempt_question.
 * ===================================================================== */
export const evaluateAttemptQuestionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { attemptQuestionId: string; transcript: string }) => {
    if (!d?.attemptQuestionId) throw new Error("attemptQuestionId is required");
    return {
      attemptQuestionId: d.attemptQuestionId,
      transcript: (d.transcript ?? "").slice(0, 5000),
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const { data: aq, error } = await supabase
      .from("attempt_questions")
      .select("id,attempt_id,question_id")
      .eq("id", data.attemptQuestionId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!aq) throw new Error("Answer slot not found");

    const { data: q } = await supabaseAdmin
      .from("questions")
      .select("prompt,model_answer")
      .eq("id", aq.question_id)
      .single();
    if (!q) throw new Error("Question missing");

    let result;
    try {
      result = await evaluateAnswer({
        question: q.prompt,
        modelAnswer: q.model_answer ?? "",
        transcript: data.transcript,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Evaluation failed";
      return { ok: false as const, error: msg };
    }

    await supabaseAdmin
      .from("attempt_questions")
      .update({
        transcript: data.transcript,
        ai_score: result.score,
        ai_feedback: result.feedback,
        answered_at: new Date().toISOString(),
      })
      .eq("id", aq.id);

    return { ok: true as const, score: result.score, feedback: result.feedback };
  });

/* =====================================================================
 * Analyze a webcam snapshot and log the verdict.
 * ===================================================================== */
export const analyzeSnapshotFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { attemptId: string; imageDataUrl: string }) => {
    if (!d?.attemptId) throw new Error("attemptId required");
    if (typeof d.attemptId !== "string" || d.attemptId.length > 64)
      throw new Error("Invalid attemptId");
    if (!d?.imageDataUrl?.startsWith("data:image/"))
      throw new Error("Invalid image data");
    if (d.imageDataUrl.length > 2_000_000)
      throw new Error("Snapshot too large");
    return { attemptId: d.attemptId, imageDataUrl: d.imageDataUrl };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: att } = await supabase
      .from("attempts")
      .select("id,student_id,test_id")
      .eq("id", data.attemptId)
      .maybeSingle();
    if (!att) throw new Error("Attempt not found");
    if (att.student_id !== userId) throw new Error("Forbidden");

    let analysis;
    try {
      analysis = await analyzeSnapshot({ imageDataUrl: data.imageDataUrl });
    } catch (e) {
      analysis = {
        verdict: "other" as const,
        notes: e instanceof Error ? e.message : "Vision failed",
      };
    }

    const storagePath = `${userId}/${data.attemptId}/${Date.now()}.jpg`;

    await supabaseAdmin.from("attempt_snapshots").insert({
      attempt_id: data.attemptId,
      storage_path: storagePath,
      ai_verdict: analysis.verdict,
      ai_notes: analysis.notes,
    });

    if (analysis.verdict !== "ok") {
      await supabaseAdmin.from("violations").insert({
        attempt_id: data.attemptId,
        type: "other",
        details: { source: "vision", verdict: analysis.verdict, notes: analysis.notes },
      });
    }

    return { ok: true as const, verdict: analysis.verdict, notes: analysis.notes };
  });
