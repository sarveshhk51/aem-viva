/**
 * Server functions: syllabus → AI questions, answer evaluation, snapshot vision.
 * No file uploads, no document parsing — questions are generated purely from
 * faculty-supplied syllabus topics + optional notes.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { generateQuestionsFromSyllabus, evaluateAnswer, analyzeSnapshot } from "./ai.server";
import { logSecurityEvent } from "./audit.server";
import { getRequest } from "@tanstack/react-start/server";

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

import { rateLimitMiddleware } from "@/middleware/rate-limiter";

/* =====================================================================
 * Generate questions from syllabus topics + notes (no document required).
 * ===================================================================== */
export const generateQuestionsFromSyllabusFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, rateLimitMiddleware])
  .inputValidator(
    (d: { classroomId: string; topics: string[]; notes?: string; count?: number }) => {
      if (!d?.classroomId) throw new Error("classroomId is required");
      if (!Array.isArray(d.topics) || d.topics.length === 0)
        throw new Error("At least one syllabus topic is required");
      if (d.topics.length > 40) throw new Error("Too many topics (max 40)");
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
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requireFacultyRole(userId);

    await logSecurityEvent(
      userId,
      "generate_questions_start",
      {
        classroomId: data.classroomId,
        topicCount: data.topics.length,
      },
      getRequest(),
    );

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
  .middleware([requireSupabaseAuth, rateLimitMiddleware])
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
      .select("id,attempt_id,question_id,prompt_snapshot,model_answer_snapshot")
      .eq("id", data.attemptQuestionId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!aq) throw new Error("Answer slot not found");

    // Prefer snapshotted text (RLS-safe). Fall back to questions table only if needed.
    let prompt = aq.prompt_snapshot ?? "";
    let modelAnswer = aq.model_answer_snapshot ?? "";
    if (!prompt) {
      const { data: q } = await supabaseAdmin
        .from("questions")
        .select("prompt,model_answer")
        .eq("id", aq.question_id)
        .single();
      if (!q) throw new Error("Question missing");
      prompt = q.prompt;
      modelAnswer = q.model_answer ?? "";
    }

    let result;
    try {
      result = await evaluateAnswer({
        question: prompt,
        modelAnswer,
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
 * Submit an attempt: save all answers, evaluate each via AI, then
 * call submit_attempt RPC which computes marks_awarded with the tiered
 * rule (>=75% full, >=60% half, else 0).
 * ===================================================================== */
export const submitAndEvaluateAttemptFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, rateLimitMiddleware])
  .inputValidator(
    (d: {
      attemptId: string;
      answers: Array<{ attemptQuestionId: string; transcript: string }>;
    }) => {
      if (!d?.attemptId) throw new Error("attemptId required");
      if (!Array.isArray(d.answers)) throw new Error("answers must be an array");
      if (d.answers.length > 200) throw new Error("Too many answers");
      const cleaned = d.answers.map((a) => ({
        attemptQuestionId: String(a?.attemptQuestionId ?? ""),
        transcript: String(a?.transcript ?? "").slice(0, 8000),
      }));
      return { attemptId: d.attemptId, answers: cleaned };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    await logSecurityEvent(
      userId,
      "attempt_submission_start",
      {
        attemptId: data.attemptId,
        answerCount: data.answers.length,
      },
      getRequest(),
    );

    // 1) Verify attempt belongs to caller and is still active.
    const { data: attempt, error: attErr } = await supabase
      .from("attempts")
      .select("id,student_id,status,test_id")
      .eq("id", data.attemptId)
      .maybeSingle();
    if (attErr) throw new Error(attErr.message);
    if (!attempt) throw new Error("Attempt not found");
    if (attempt.student_id !== userId) throw new Error("Forbidden");
    if (attempt.status === "submitted") {
      return { ok: true as const, alreadySubmitted: true };
    }

    // 2) Load attempt_questions with snapshot fields.
    const { data: aqRows, error: aqErr } = await supabaseAdmin
      .from("attempt_questions")
      .select("id,prompt_snapshot,model_answer_snapshot")
      .eq("attempt_id", data.attemptId);
    if (aqErr) throw new Error(aqErr.message);
    const aqMap = new Map<string, { prompt: string; model: string }>();
    (aqRows ?? []).forEach((r) =>
      aqMap.set(r.id, {
        prompt: r.prompt_snapshot ?? "",
        model: r.model_answer_snapshot ?? "",
      }),
    );

    // 3) Persist transcripts immediately so we never lose student work.
    await Promise.all(
      data.answers.map((a) =>
        supabaseAdmin
          .from("attempt_questions")
          .update({ transcript: a.transcript, answered_at: new Date().toISOString() })
          .eq("id", a.attemptQuestionId)
          .eq("attempt_id", data.attemptId),
      ),
    );

    // 4) Evaluate every answer (parallel, capped concurrency).
    const concurrency = 4;
    const results: Array<{ id: string; score: number; feedback: string }> = [];
    let cursor = 0;
    async function worker() {
      while (cursor < data.answers.length) {
        const i = cursor++;
        const a = data.answers[i];
        const meta = aqMap.get(a.attemptQuestionId);
        if (!meta) continue;
        const transcript = a.transcript.trim();
        if (transcript.length === 0) {
          results.push({ id: a.attemptQuestionId, score: 0, feedback: "No answer provided." });
          continue;
        }
        try {
          const r = await evaluateAnswer({
            question: meta.prompt,
            modelAnswer: meta.model,
            transcript,
          });
          results.push({ id: a.attemptQuestionId, score: r.score, feedback: r.feedback });
        } catch (e) {
          console.error("[submitAndEvaluate] eval failed", e);
          results.push({
            id: a.attemptQuestionId,
            score: 0,
            feedback: "AI evaluation failed — pending faculty review.",
          });
        }
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));

    // 5) Persist scores.
    await Promise.all(
      results.map((r) =>
        supabaseAdmin
          .from("attempt_questions")
          .update({ ai_score: r.score, ai_feedback: r.feedback })
          .eq("id", r.id),
      ),
    );

    // 6) Finalize via RPC (uses caller's auth context so RLS check on attempt holds).
    const { data: finalScore, error: rpcErr } = await supabase.rpc("submit_attempt", {
      _attempt_id: data.attemptId,
    });
    if (rpcErr) throw new Error(rpcErr.message);

    return {
      ok: true as const,
      alreadySubmitted: false,
      score: typeof finalScore === "number" ? finalScore : Number(finalScore ?? 0),
    };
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
    if (!d?.imageDataUrl?.startsWith("data:image/")) throw new Error("Invalid image data");
    if (d.imageDataUrl.length > 2_000_000) throw new Error("Snapshot too large");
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
        details: {
          source: "vision",
          verdict: analysis.verdict,
          notes: analysis.notes,
          persons: analysis.persons,
          phones: analysis.phones,
          cheating_type:
            analysis.verdict === "phone"
              ? "phone"
              : analysis.verdict === "multiple_faces"
                ? "multiple_persons"
                : "other",
        },
      });
    }

    return { ok: true as const, verdict: analysis.verdict, notes: analysis.notes };
  });
