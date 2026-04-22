import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { parseDocument } from "./parsing.server";
import { generateQuestionsFromText } from "./ai.server";

/**
 * Parse an already-uploaded source document and store its text on the row.
 * Caller passes documentId (the source_documents row id).
 */
export const parseDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { documentId: string }) => {
    if (!d?.documentId) throw new Error("documentId is required");
    return d;
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    // Verify ownership through RLS-scoped query.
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
      const parsed = await parseDocument(
        buf,
        doc.mime_type ?? "",
        doc.file_name
      );

      await supabaseAdmin
        .from("source_documents")
        .update({
          status: "parsed",
          parsed_text: parsed.text,
          error_message: null,
        })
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
      // Surface a recoverable error shape.
      return {
        ok: false as const,
        documentId: doc.id,
        error: msg,
        userId, // (used to keep userId reachable for the type checker)
      };
    }
  });

/**
 * Generate ~50 questions for a classroom from a document's parsed text
 * (or from a raw text override the faculty edited).
 */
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

    // Verify classroom + document ownership via the user's RLS-scoped client.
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
      throw new Error(
        "Not enough source text to generate questions. Please upload a richer document."
      );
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
      return {
        ok: false as const,
        error: "AI returned 0 questions. Try a longer document.",
      };
    }

    // Insert with admin client (we already verified ownership above).
    const rows = questions.map((q) => {
      if (q.type === "mcq") {
        const opts = (q.options ?? []).map((o) => o.text);
        const correctIndex = (q.options ?? []).findIndex((o) => o.is_correct);
        return {
          classroom_id: data.classroomId,
          source_document_id: data.documentId,
          created_by: userId,
          type: "mcq" as const,
          difficulty: q.difficulty,
          topic: q.topic,
          prompt: q.prompt,
          options: opts,
          correct_option_index: correctIndex >= 0 ? correctIndex : 0,
          model_answer: q.model_answer ?? null,
        };
      }
      return {
        classroom_id: data.classroomId,
        source_document_id: data.documentId,
        created_by: userId,
        type: "descriptive" as const,
        difficulty: q.difficulty,
        topic: q.topic,
        prompt: q.prompt,
        options: null,
        correct_option_index: null,
        model_answer: q.model_answer ?? null,
      };
    });

    const { data: inserted, error: insErr } = await supabaseAdmin
      .from("questions")
      .insert(rows)
      .select("id");
    if (insErr) {
      return { ok: false as const, error: insErr.message };
    }
    return {
      ok: true as const,
      insertedCount: inserted?.length ?? 0,
    };
  });
