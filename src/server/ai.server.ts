// Server-only Lovable AI client: question generation, answer evaluation, snapshot vision.

const GATEWAY_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";

export interface GeneratedQuestion {
  type: "descriptive";
  topic: string;
  difficulty: "easy" | "medium" | "hard";
  prompt: string;
  model_answer: string;
}

const SYSTEM_PROMPT = `You are an expert university viva question designer.
You will be given study material (extracted text). Generate a DIVERSE pool of DESCRIPTIVE viva questions designed for spoken answers (not MCQ).
Rules:
- ALL questions are open-ended, descriptive, suitable for an oral viva (1-3 sentence answers).
- Spread across 3 difficulty levels: easy / medium / hard.
- Tag each with a short "topic" (e.g. "Backpropagation", "Recurrent Networks").
- Questions must be answerable from the given material — do NOT invent facts.
- Provide a concise, accurate model answer (2-4 sentences) that captures the key concepts.
- Avoid duplicates and trivially-similar questions.
Return ONLY via the provided tool call.`;

export async function generateQuestionsFromText(args: {
  text: string;
  count: number;
  topicHint?: string;
}): Promise<GeneratedQuestion[]> {
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) throw new Error("LOVABLE_API_KEY is not configured");

  const trimmed = args.text.slice(0, 30000);
  const userPrompt = `Source material${args.topicHint ? ` (focus: ${args.topicHint})` : ""}:

"""
${trimmed}
"""

Generate ${args.count} unique descriptive viva questions following the rules.`;

  const body = {
    model: "google/gemini-3-flash-preview",
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "emit_questions",
          description: "Return the generated descriptive viva question pool.",
          parameters: {
            type: "object",
            properties: {
              questions: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    topic: { type: "string" },
                    difficulty: { type: "string", enum: ["easy", "medium", "hard"] },
                    prompt: { type: "string" },
                    model_answer: { type: "string" },
                  },
                  required: ["topic", "difficulty", "prompt", "model_answer"],
                },
              },
            },
            required: ["questions"],
          },
        },
      },
    ],
    tool_choice: { type: "function", function: { name: "emit_questions" } },
  };

  const res = await fetch(GATEWAY_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    if (res.status === 429) throw new Error("AI rate limit reached. Wait a minute and retry.");
    if (res.status === 402) throw new Error("AI credits exhausted. Add credits and retry.");
    const t = await res.text();
    throw new Error(`AI gateway error (${res.status}): ${t.slice(0, 300)}`);
  }

  const json = await res.json();
  const tool = json.choices?.[0]?.message?.tool_calls?.[0];
  if (!tool?.function?.arguments) throw new Error("AI returned no questions.");
  const parsed = JSON.parse(tool.function.arguments) as {
    questions: Array<Omit<GeneratedQuestion, "type">>;
  };
  return (parsed.questions ?? [])
    .filter((q) => q && q.prompt && q.model_answer)
    .map((q) => ({ ...q, type: "descriptive" as const }));
}

// =====================================================================
// Answer evaluation: compares student transcript vs model answer.
// =====================================================================

export interface EvaluationResult {
  score: number; // 0-100
  feedback: string;
}

const EVAL_SYSTEM = `You are a strict but fair viva examiner.
Given a question, a model answer, and the student's spoken response (transcribed), evaluate the student's understanding.
Score 0-100 based on:
- Semantic similarity to the model answer
- Concept coverage (did they hit the key ideas?)
- Keyword/terminology accuracy
Be lenient on grammar/fluency since this is a transcription of speech.
Return ONLY via the provided tool call.`;

export async function evaluateAnswer(args: {
  question: string;
  modelAnswer: string;
  transcript: string;
}): Promise<EvaluationResult> {
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) throw new Error("LOVABLE_API_KEY is not configured");

  const transcript = args.transcript.trim();
  if (transcript.length === 0) {
    return { score: 0, feedback: "No spoken answer was recorded." };
  }

  const body = {
    model: "google/gemini-3-flash-preview",
    messages: [
      { role: "system", content: EVAL_SYSTEM },
      {
        role: "user",
        content: `QUESTION:\n${args.question}\n\nMODEL ANSWER:\n${args.modelAnswer}\n\nSTUDENT RESPONSE (speech-to-text):\n${transcript}\n\nEvaluate now.`,
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "emit_evaluation",
          description: "Return the score and feedback.",
          parameters: {
            type: "object",
            properties: {
              score: { type: "number", description: "0-100" },
              feedback: {
                type: "string",
                description: "1-2 sentences explaining strengths and gaps.",
              },
            },
            required: ["score", "feedback"],
          },
        },
      },
    ],
    tool_choice: { type: "function", function: { name: "emit_evaluation" } },
  };

  const res = await fetch(GATEWAY_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    if (res.status === 429) throw new Error("AI rate limit reached.");
    if (res.status === 402) throw new Error("AI credits exhausted.");
    throw new Error(`AI gateway error (${res.status})`);
  }
  const json = await res.json();
  const tool = json.choices?.[0]?.message?.tool_calls?.[0];
  if (!tool?.function?.arguments) {
    return { score: 0, feedback: "Evaluation failed." };
  }
  const parsed = JSON.parse(tool.function.arguments) as EvaluationResult;
  const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0)));
  return { score, feedback: parsed.feedback ?? "" };
}

// =====================================================================
// Snapshot vision check: face presence / multiple faces / looking away.
// =====================================================================

export type SnapshotVerdict =
  | "ok"
  | "no_face"
  | "multiple_faces"
  | "looking_away"
  | "other";

export interface SnapshotAnalysis {
  verdict: SnapshotVerdict;
  notes: string;
}

const VISION_SYSTEM = `You are an exam proctor analyzing a webcam snapshot from a student taking a viva exam.
Decide ONE verdict:
- "ok": exactly one person, looking at the screen
- "no_face": no clearly visible face
- "multiple_faces": more than one person visible
- "looking_away": person is clearly looking off-screen for an extended pose (not just a glance)
- "other": image is unusable (too dark, blocked, etc.)
Return ONLY via the provided tool call.`;

export async function analyzeSnapshot(args: {
  imageDataUrl: string; // "data:image/jpeg;base64,..."
}): Promise<SnapshotAnalysis> {
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) throw new Error("LOVABLE_API_KEY is not configured");

  const body = {
    model: "google/gemini-3-flash-preview",
    messages: [
      { role: "system", content: VISION_SYSTEM },
      {
        role: "user",
        content: [
          { type: "text", text: "Analyze this snapshot." },
          { type: "image_url", image_url: { url: args.imageDataUrl } },
        ],
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "emit_verdict",
          description: "Return the proctoring verdict.",
          parameters: {
            type: "object",
            properties: {
              verdict: {
                type: "string",
                enum: ["ok", "no_face", "multiple_faces", "looking_away", "other"],
              },
              notes: { type: "string" },
            },
            required: ["verdict", "notes"],
          },
        },
      },
    ],
    tool_choice: { type: "function", function: { name: "emit_verdict" } },
  };

  const res = await fetch(GATEWAY_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    return { verdict: "other", notes: `Vision error ${res.status}` };
  }
  const json = await res.json();
  const tool = json.choices?.[0]?.message?.tool_calls?.[0];
  if (!tool?.function?.arguments) {
    return { verdict: "other", notes: "No verdict returned." };
  }
  const parsed = JSON.parse(tool.function.arguments) as SnapshotAnalysis;
  return {
    verdict: parsed.verdict ?? "other",
    notes: parsed.notes ?? "",
  };
}
