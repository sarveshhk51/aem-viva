import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { parseDocument } from "./parsing.server";
import {
  generateQuestionsFromText,
  evaluateAnswer,
  analyzeSnapshot,
} from "./ai.server";

/**
 * Hide internal database/library messages from clients while still logging
 * the real error server-side for debugging. Pass a stable user-facing message.
 */
function safeFail(scope: string, err: unknown, userMessage: string): never {
  console.error(`[${scope}]`, err);
  throw new Error(userMessage);
}

/** Verify the caller has the faculty (or admin) role. */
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


const ALLOWED_MIME = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/octet-stream", // some browsers send this for pptx/docx
  "",
]);
const MAX_BYTES = 30 * 1024 * 1024; // 30 MB hard cap server-side

function base64ToBytes(b64: string): Uint8Array {
  // strip optional data URL prefix
  const clean = b64.includes(",") ? b64.split(",", 2)[1] : b64;
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Stream-style document parsing. The browser sends the file bytes (base64) directly
 * to this server function. We parse in memory, persist ONLY the extracted text,
 * and never write the original file to storage or disk.
 */
export const parseDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      classroomId: string;
      fileName: string;
      mimeType?: string | null;
      fileBase64: string;
      sizeBytes?: number;
    }) => {
      if (!d?.classroomId) throw new Error("classroomId is required");
      if (!d?.fileName) throw new Error("fileName is required");
      if (!d?.fileBase64) throw new Error("fileBase64 is required");
      if (d.sizeBytes && d.sizeBytes > MAX_BYTES)
        throw new Error("File exceeds 30 MB limit");
      const mt = d.mimeType ?? "";
      if (!ALLOWED_MIME.has(mt)) {
        const lower = d.fileName.toLowerCase();
        if (
          !lower.endsWith(".pdf") &&
          !lower.endsWith(".pptx") &&
          !lower.endsWith(".docx")
        ) {
          throw new Error("Unsupported file type. Upload PDF, PPTX, or DOCX.");
        }
      }
      return {
        classroomId: d.classroomId,
        fileName: d.fileName.slice(0, 255),
        mimeType: mt,
        fileBase64: d.fileBase64,
      };
    }
  )
  .handler(async ({ data, context }) => {
    const t0 = Date.now();
    const { supabase, userId } = context;

    // Explicit role check — defense in depth on top of RLS.
    await requireFacultyRole(userId);

    // Authorization: caller must own the classroom.
    const { data: cls, error: clsErr } = await supabase
      .from("classrooms")
      .select("id")
      .eq("id", data.classroomId)
      .maybeSingle();
    if (clsErr) safeFail("parseDocument.cls", clsErr, "Classroom lookup failed");
    if (!cls) throw new Error("Classroom not found or access denied");

    // Decode in-memory only. Never touch storage.
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(data.fileBase64);
    } catch {
      throw new Error("Invalid file payload");
    }
    if (bytes.byteLength === 0) throw new Error("File is empty");
    if (bytes.byteLength > MAX_BYTES) throw new Error("File exceeds 30 MB limit");

    // Insert a tracking row with no storage_path. (Column is NOT NULL in the
    // schema, so we set it to "memory://<id>" purely as a marker.)
    const { data: row, error: insErr } = await supabaseAdmin
      .from("source_documents")
      .insert({
        classroom_id: data.classroomId,
        uploader_id: userId,
        file_name: data.fileName,
        mime_type: data.mimeType || null,
        storage_path: "memory://pending",
        status: "parsing",
      })
      .select("id")
      .single();
    if (insErr || !row) throw new Error(insErr?.message ?? "DB insert failed");
    const documentId = row.id;

    try {
      const buf = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer;
      // 60s parsing timeout (DoS protection)
      const parsed = await Promise.race([
        parseDocument(buf, data.mimeType, data.fileName),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error("Parsing timed out after 60s. Try a smaller file.")),
            60_000,
          ),
        ),
      ]);
      const elapsed = Date.now() - t0;

      console.log(
        `[parseDocument] ${data.fileName} (${data.mimeType || "?"}) ` +
          `→ ${parsed.text.length} chars / ${parsed.pageCount}p in ${elapsed}ms`
      );

      // Validation: enough usable text?
      if (parsed.text.replace(/\s+/g, " ").trim().length < 200) {
        const msg =
          "We extracted very little text from this file. " +
          "If it's a scanned PDF or image-only document, please upload a text-based version.";
        await supabaseAdmin
          .from("source_documents")
          .update({ status: "failed", error_message: msg })
          .eq("id", documentId);
        return { ok: false as const, documentId, error: msg };
      }

      await supabaseAdmin
        .from("source_documents")
        .update({
          status: "parsed",
          parsed_text: parsed.text,
          error_message: null,
          // We never store the file. Make the marker explicit.
          storage_path: `memory://${documentId}`,
        })
        .eq("id", documentId);

      // Best-effort: ensure no stray bytes ever ended up in storage.
      void supabaseAdmin.storage
        .from("source-docs")
        .remove([`memory://${documentId}`])
        .catch(() => undefined);

      return {
        ok: true as const,
        documentId,
        text: parsed.text,
        pageCount: parsed.pageCount,
        pages: parsed.pages,
        elapsedMs: elapsed,
      };
    } catch (e) {
      const msg =
        (e instanceof Error && e.message) ||
        (typeof e === "string" && e) ||
        "Parsing failed unexpectedly. Please try a different file.";
      console.error(`[parseDocument] ${data.fileName} failed:`, e);
      await supabaseAdmin
        .from("source_documents")
        .update({ status: "failed", error_message: msg })
        .eq("id", documentId);
      return { ok: false as const, documentId, error: msg };
    }
  });

/** Re-run parsing on an existing document — accepts the file bytes again. */
export const reparseDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      documentId: string;
      fileBase64: string;
      mimeType?: string | null;
      fileName?: string;
      sizeBytes?: number;
    }) => {
      if (!d?.documentId) throw new Error("documentId is required");
      if (!d?.fileBase64) throw new Error("fileBase64 is required");
      if (d.sizeBytes && d.sizeBytes > MAX_BYTES)
        throw new Error("File exceeds 30 MB limit");
      const mt = d.mimeType ?? "";
      const fn = (d.fileName ?? "").toLowerCase();
      if (!ALLOWED_MIME.has(mt)) {
        if (
          !fn.endsWith(".pdf") &&
          !fn.endsWith(".pptx") &&
          !fn.endsWith(".docx")
        ) {
          throw new Error("Unsupported file type. Upload PDF, PPTX, or DOCX.");
        }
      }
      return {
        documentId: d.documentId,
        fileBase64: d.fileBase64,
        mimeType: mt,
        fileName: (d.fileName ?? "").slice(0, 255),
      };
    }
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await requireFacultyRole(userId);
    const { data: doc, error } = await supabase
      .from("source_documents")
      .select("id,file_name,mime_type")
      .eq("id", data.documentId)
      .maybeSingle();
    if (error) safeFail("reparse.lookup", error, "Document lookup failed");
    if (!doc) throw new Error("Document not found");

    await supabaseAdmin
      .from("source_documents")
      .update({ status: "parsing", error_message: null })
      .eq("id", doc.id);

    try {
      const bytes = base64ToBytes(data.fileBase64);
      const buf = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer;
      const parsed = await parseDocument(
        buf,
        data.mimeType ?? doc.mime_type ?? "",
        data.fileName ?? doc.file_name
      );
      if (parsed.text.replace(/\s+/g, " ").trim().length < 200) {
        const msg = "Unable to extract enough text. Please upload a valid document.";
        await supabaseAdmin
          .from("source_documents")
          .update({ status: "failed", error_message: msg })
          .eq("id", doc.id);
        return { ok: false as const, error: msg };
      }
      await supabaseAdmin
        .from("source_documents")
        .update({ status: "parsed", parsed_text: parsed.text, error_message: null })
        .eq("id", doc.id);
      return {
        ok: true as const,
        documentId: doc.id,
        text: parsed.text,
        pageCount: parsed.pageCount,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Parsing failed";
      await supabaseAdmin
        .from("source_documents")
        .update({ status: "failed", error_message: msg })
        .eq("id", doc.id);
      return { ok: false as const, error: msg };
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
    await requireFacultyRole(userId);
    const { data: cls, error: clsErr } = await supabase
      .from("classrooms")
      .select("id")
      .eq("id", data.classroomId)
      .maybeSingle();
    if (clsErr) safeFail("generate.cls", clsErr, "Classroom lookup failed");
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
  .inputValidator((d: { attemptId: string; imageDataUrl: string }) => {
    if (!d?.attemptId) throw new Error("attemptId required");
    if (typeof d.attemptId !== "string" || d.attemptId.length > 64)
      throw new Error("Invalid attemptId");
    if (!d?.imageDataUrl?.startsWith("data:image/"))
      throw new Error("Invalid image data");
    // Cap payload size: ~1.5 MB base64 image max
    if (d.imageDataUrl.length > 2_000_000)
      throw new Error("Snapshot too large");
    return { attemptId: d.attemptId, imageDataUrl: d.imageDataUrl };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    // Verify attempt belongs to caller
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

    // SERVER-DERIVED storage path — never trust the client.
    const storagePath = `${userId}/${data.attemptId}/${Date.now()}.jpg`;

    await supabaseAdmin.from("attempt_snapshots").insert({
      attempt_id: data.attemptId,
      storage_path: storagePath,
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
