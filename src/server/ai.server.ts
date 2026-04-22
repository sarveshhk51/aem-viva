// Server-only Lovable AI client for question generation.

const GATEWAY_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";

export interface GeneratedMcqOption {
  text: string;
  is_correct: boolean;
}

export interface GeneratedQuestion {
  type: "mcq" | "descriptive";
  topic: string;
  difficulty: "easy" | "medium" | "hard";
  prompt: string;
  options?: GeneratedMcqOption[]; // for mcq
  model_answer?: string; // for descriptive (or rationale for mcq)
}

const SYSTEM_PROMPT = `You are an expert university viva question designer.
You will be given study material (extracted text). Generate a DIVERSE pool of viva-style questions.
Rules:
- Mix question types: ~70% MCQ (4 options each, exactly one correct) and ~30% descriptive.
- Spread across 3 difficulty levels: easy / medium / hard.
- Tag each with a short "topic" (e.g. "Backpropagation", "Recurrent Networks").
- Questions must be answerable from the given material — do NOT invent facts not present.
- For MCQ: write 4 plausible options; mark exactly one as correct.
- For descriptive: provide a concise model answer (2-3 sentences).
- Avoid duplicates and trivially-similar questions.
Return ONLY via the provided tool call.`;

export async function generateQuestionsFromText(args: {
  text: string;
  count: number;
  topicHint?: string;
}): Promise<GeneratedQuestion[]> {
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) throw new Error("LOVABLE_API_KEY is not configured");

  // Limit input to keep request size sane (~30k chars ≈ 8k tokens).
  const trimmed = args.text.slice(0, 30000);
  const userPrompt = `Source material${args.topicHint ? ` (focus: ${args.topicHint})` : ""}:

"""
${trimmed}
"""

Generate ${args.count} unique questions following the rules.`;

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
          description: "Return the generated question pool.",
          parameters: {
            type: "object",
            properties: {
              questions: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    type: { type: "string", enum: ["mcq", "descriptive"] },
                    topic: { type: "string" },
                    difficulty: {
                      type: "string",
                      enum: ["easy", "medium", "hard"],
                    },
                    prompt: { type: "string" },
                    options: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          text: { type: "string" },
                          is_correct: { type: "boolean" },
                        },
                        required: ["text", "is_correct"],
                      },
                    },
                    model_answer: { type: "string" },
                  },
                  required: ["type", "topic", "difficulty", "prompt"],
                },
              },
            },
            required: ["questions"],
          },
        },
      },
    ],
    tool_choice: {
      type: "function",
      function: { name: "emit_questions" },
    },
  };

  const res = await fetch(GATEWAY_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    if (res.status === 429) {
      throw new Error(
        "AI rate limit reached. Please wait a minute and try again."
      );
    }
    if (res.status === 402) {
      throw new Error(
        "AI credits exhausted. Add credits in your workspace and retry."
      );
    }
    const t = await res.text();
    throw new Error(`AI gateway error (${res.status}): ${t.slice(0, 300)}`);
  }

  const json = await res.json();
  const tool = json.choices?.[0]?.message?.tool_calls?.[0];
  if (!tool?.function?.arguments) {
    throw new Error("AI returned no questions. Try again with more material.");
  }
  const parsed = JSON.parse(tool.function.arguments) as {
    questions: GeneratedQuestion[];
  };
  // Normalize MCQ correctness — ensure exactly one correct option.
  return (parsed.questions ?? [])
    .filter((q) => q && q.prompt)
    .map((q) => {
      if (q.type === "mcq") {
        const opts = (q.options ?? []).slice(0, 4);
        const correctIdx = opts.findIndex((o) => o.is_correct);
        const fixed = opts.map((o, i) => ({
          text: o.text,
          is_correct: i === (correctIdx >= 0 ? correctIdx : 0),
        }));
        return { ...q, options: fixed };
      }
      return q;
    });
}
