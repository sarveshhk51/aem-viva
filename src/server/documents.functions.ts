import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { parseDocument } from "./parsing.server";
import {
  generateQuestionsFromText,
  evaluateAnswer,
  analyzeSnapshot,
} from "./ai.server";

/** Parse an uploaded source document and store extracted text. */
export const parseDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { documentId: string }) => {
    if (!d?.documentId) throw new Error("documentId is required");
    return d;
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: doc, error } = await supabase
      .from("source_documents")
      .select("id,classroom_id,storage_path,mime_type,file_name,status")
      .eq("id", data.documentId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!doc) throw new Error("Document not found or access denied");

    await supabaseAdmin
      .from("source_documents")
      .update({ status: "parsing", error_message: null })
      .eq("id", doc.id);

    try {
      const { data: file, error: dlErr } = await supabaseAdmin.storage
        .from("source-docs")
        .download(doc.storage_path);
      if (dlErr || !file) throw new Error(dlErr?.message ?? "Download failed");

      const buf = await file.arrayBuffer();
      const parsed = await parseDocument(buf, doc.mime_type ?? "", doc.file_name);

      await supabaseAdmin
        .from("source_documents")
        .update({ status: "parsed", parsed_text: parsed.text, error_message: null })
        .eq("id", doc.id);

      return {
        ok: true as const,
        documentId: doc.id,
        text: parsed.text,
        pageCount: parsed.pageCount,
        pages: parsed.pages,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Parsing failed";
      await supabaseAdmin
        .from("source_documents")
        .update({ status: "failed", error_message: msg })
        .eq("id", doc.id);
      return { ok: false as const, documentId: doc.id, error: msg, userId };
    }
  });

/** Generate descriptive viva questions for a classroom. */
export const generateQuestionsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      classroomId: string;
      documentId: string;
      sourceText?: string;
      count?: number;
      topicHint?: string;
    }) => {
      if (!d?.classroomId) throw new Error("classroomId is required");
      if (!d?.documentId) throw new Error("documentId is required");
      return {
        classroomId: d.classroomId,
        documentId: d.documentId,
        sourceText: d.sourceText ?? "",
        count: Math.min(Math.max(d.count ?? 50, 5), 60),
        topicHint: d.topicHint ?? "",
      };
    }
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: cls, error: clsErr } = await supabase
      .from("classrooms")
      .select("id")
      .eq("id", data.classroomId)
      .maybeSingle();
    if (clsErr) throw new Error(clsErr.message);
    if (!cls) throw new Error("Classroom not found or access denied");

    const { data: doc } = await supabase
      .from("source_documents")
      .select("id,parsed_text,classroom_id")
      .eq("id", data.documentId)
      .maybeSingle();
    if (!doc) throw new Error("Source document not found");
    if (doc.classroom_id !== data.classroomId)
      throw new Error("Document does not belong to this classroom");

    const text = (data.sourceText && data.sourceText.trim().length > 200
      ? data.sourceText
      : doc.parsed_text ?? ""
    ).trim();
    if (text.length < 200) {
      throw new Error("Need at least 200 characters of source text.");
    }

    let questions;
    try {
      questions = await generateQuestionsFromText({
        text,
        count: data.count,
        topicHint: data.topicHint,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Generation failed";
      return { ok: false as const, error: msg };
    }
    if (questions.length === 0) {
      return { ok: false as const, error: "AI returned 0 questions." };
    }

    const rows = questions.map((q) => ({
      classroom_id: data.classroomId,
      source_document_id: data.documentId,
      created_by: userId,
      type: "descriptive" as const,
      difficulty: q.difficulty,
      topic: q.topic,
      prompt: q.prompt,
      options: null,
      correct_option_index: null,
      model_answer: q.model_answer,
    }));

    const { data: inserted, error: insErr } = await supabaseAdmin
      .from("questions")
      .insert(rows)
      .select("id");
    if (insErr) return { ok: false as const, error: insErr.message };
    return { ok: true as const, insertedCount: inserted?.length ?? 0 };
  });

/** Evaluate a student's spoken answer for ONE attempt_question. */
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
    // Verify the attempt_question belongs to this student via RLS-scoped read.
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

/** Analyze a webcam snapshot and log the verdict. */
export const analyzeSnapshotFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { attemptId: string; imageDataUrl: string; storagePath: string }) => {
    if (!d?.attemptId) throw new Error("attemptId required");
    if (!d?.imageDataUrl?.startsWith("data:image/"))
      throw new Error("Invalid image data");
    if (!d?.storagePath) throw new Error("storagePath required");
    return d;
  })
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    // Verify attempt belongs to caller
    const { data: att } = await supabase
      .from("attempts")
      .select("id,student_id,test_id")
      .eq("id", data.attemptId)
      .maybeSingle();
    if (!att) throw new Error("Attempt not found");

    let analysis;
    try {
      analysis = await analyzeSnapshot({ imageDataUrl: data.imageDataUrl });
    } catch (e) {
      analysis = {
        verdict: "other" as const,
        notes: e instanceof Error ? e.message : "Vision failed",
      };
    }

    await supabaseAdmin.from("attempt_snapshots").insert({
      attempt_id: data.attemptId,
      storage_path: data.storagePath,
      ai_verdict: analysis.verdict,
      ai_notes: analysis.notes,
    });

    // If suspicious, log a violation
    if (analysis.verdict !== "ok") {
      await supabaseAdmin.from("violations").insert({
        attempt_id: data.attemptId,
        type: "other",
        details: { source: "vision", verdict: analysis.verdict, notes: analysis.notes },
      });
    }

    return { ok: true as const, verdict: analysis.verdict, notes: analysis.notes };
  });
