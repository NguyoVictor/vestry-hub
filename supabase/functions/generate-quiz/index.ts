import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { aiCors, aiErrorResponse, aiJson, AiError, beginAiRequest, chatCompletion, failAiRequest, type AiRequest } from "../_shared/ai.ts";

async function extractText(fileBytes: Uint8Array, ext: string): Promise<string> {
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const raw = decoder.decode(fileBytes);

  if (ext === "txt") {
    return raw;
  }

  if (ext === "pdf") {
    // Extract text between stream markers and readable ASCII
    const textMatches = raw.match(/BT[\s\S]*?ET/g) || [];
    const fromMarkers = textMatches
      .join(" ")
      .replace(/\(([^)]+)\)/g, "$1 ")
      .replace(/[^\x20-\x7E\n]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (fromMarkers.length > 200) return fromMarkers;
    // Fallback: extract all readable ASCII
    return raw.replace(/[^\x20-\x7E\n]/g, " ").replace(/\s+/g, " ").trim();
  }

  if (ext === "docx") {
    // DOCX is a ZIP — extract w:t XML text nodes
    const xmlMatches = raw.match(/<w:t[^>]*>([^<]+)<\/w:t>/g) || [];
    const text = xmlMatches.map(m => m.replace(/<[^>]+>/g, "")).join(" ").replace(/\s+/g, " ").trim();
    if (text.length > 50) return text;
    // Fallback: extract readable ASCII
    return raw.replace(/[^\x20-\x7E\n]/g, " ").replace(/\s+/g, " ").trim();
  }

  if (ext === "pptx") {
    // PPTX is a ZIP — extract a:t XML text nodes
    const xmlMatches = raw.match(/<a:t>([^<]+)<\/a:t>/g) || [];
    const text = xmlMatches.map(m => m.replace(/<[^>]+>/g, "")).join(" ").replace(/\s+/g, " ").trim();
    if (text.length > 50) return text;
    return raw.replace(/[^\x20-\x7E\n]/g, " ").replace(/\s+/g, " ").trim();
  }

  // Default: return as text
  return raw;
}

// Before 7 Dec: no sign-in, not counted, and any file path in quiz-documents
// could be read with full rights (another church's documents included). Now staff
// of the church only, files only from that church's folder, metered.
const MAX_BASE64 = 14_000_000; // ~10 MB file

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: aiCors });
  if (req.method !== "POST") return aiJson({ error: "method_not_allowed" }, 405);

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
  let request: AiRequest | null = null;
  try {
    const {
      tenant_id, file_path, file_base64, file_name, file_type,
      grade_level, dok_levels, question_types, num_questions, language,
    } = await req.json().catch(() => ({}));

    if (!file_path && !file_base64) throw new AiError("file_required", 400);
    if (file_path && (typeof file_path !== "string" || !file_path.startsWith(`${tenant_id}/`) || file_path.includes(".."))) {
      throw new AiError("forbidden", 403);
    }
    if (file_base64 && (typeof file_base64 !== "string" || file_base64.length > MAX_BASE64)) throw new AiError("file_too_large", 413);
    request = await beginAiRequest(req, service, tenant_id, "generate-quiz");

    let fileBytes: Uint8Array;
    if (file_path) {
      const { data: fileData, error: downloadErr } = await service.storage.from("quiz-documents").download(file_path);
      if (downloadErr || !fileData) throw new AiError("file_missing", 404, "The document could not be found.");
      fileBytes = new Uint8Array(await fileData.arrayBuffer());
    } else {
      const bin = atob(file_base64);
      fileBytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) fileBytes[i] = bin.charCodeAt(i);
    }

    const ext = String(file_type || String(file_name ?? "").split(".").pop() || "txt").toLowerCase();
    const truncated = (await extractText(fileBytes, ext)).slice(0, 12000);
    if (truncated.trim().length < 30) throw new AiError("no_text", 422, "Could not extract enough text from the document. Please try a TXT or DOCX file.");

    const n = Number(num_questions);
    const resolvedCount = Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 30) : 10;
    const list = (v: unknown, d: string) => Array.isArray(v) && v.length > 0 ? v.map(x => String(x).slice(0, 40)).slice(0, 8).join(", ") : d;
    const dokStr = list(dok_levels, "Level 1");
    const typesStr = list(question_types, "MCQ");
    const grade = String(grade_level || "University").slice(0, 60);
    const lang = String(language || "English").slice(0, 40);

    const systemPrompt = `You are an expert educational assessment creator. Generate quiz questions strictly following the specifications. Return ONLY a valid JSON array — no markdown fences, no explanation, no preamble. Start your response with [ and end with ].`;
    const userPrompt = `Generate exactly ${resolvedCount} quiz questions based on this document.

SPECIFICATIONS:
- Grade Level: ${grade}
- Depth of Knowledge: ${dokStr}
- Question Types to use: ${typesStr}
- Output Language: ${lang}
- Total questions: ${resolvedCount}

DOCUMENT:
${truncated}

RETURN FORMAT — a JSON array of ${resolvedCount} objects. Use these formats based on type:

MCQ: {"type":"MCQ","text":"Question?","options":["A","B","C","D"],"correctIndex":0,"correctAnswer":"A","dok":"Level 1","points":1,"timeLimit":30}
Fill in the blank: {"type":"Fill in the blank","text":"The ___ is the foundation.","correctAnswer":"Bible","dok":"Level 1","points":1,"timeLimit":30}
Open: {"type":"Open","text":"Explain the significance of...","modelAnswer":"A good answer includes...","dok":"Level 3","points":5,"timeLimit":120}
Passage: {"type":"Passage","passage":"Short passage text here...","text":"According to the passage...","options":["A","B","C","D"],"correctIndex":0,"correctAnswer":"A","dok":"Level 2","points":2,"timeLimit":60}

Rules:
- Distribute question types proportionally across ${resolvedCount} questions based on: ${typesStr}
- Match ${grade} vocabulary and complexity
- Write everything in ${lang}
- Return EXACTLY ${resolvedCount} questions`;

    const raw = await chatCompletion([{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }], { maxTokens: 4096, temperature: 0.6 });
    const match = raw.match(/\[[\s\S]*\]/);
    let questions: unknown;
    try { questions = match ? JSON.parse(match[0]) : null; } catch { questions = null; }
    if (!Array.isArray(questions)) throw new AiError("ai_bad_output", 502, "The AI did not return questions. Please try again.");

    if (file_path) await service.storage.from("quiz-documents").remove([file_path]).catch(() => {});
    return aiJson({ ok: true, questions, count: questions.length });
  } catch (err) {
    await failAiRequest(service, request);
    return aiErrorResponse("generate-quiz", err);
  }
});
