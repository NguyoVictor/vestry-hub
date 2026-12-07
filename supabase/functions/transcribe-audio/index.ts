import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { aiCors, aiErrorResponse, aiJson, AiError, beginAiRequest, chatCompletion, failAiRequest, transcribe, type AiRequest } from "../_shared/ai.ts";

// Sermon audio -> transcript (+ optional formatted notes). Was open to anyone and
// not counted; now staff of the church only, one AI request per call.
const MAX_BYTES = 25 * 1024 * 1024; // provider limit

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: aiCors });
  if (req.method !== "POST") return aiJson({ error: "method_not_allowed" }, 405);

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
  let request: AiRequest | null = null;
  try {
    const form = await req.formData().catch(() => null);
    const audio = form?.get("file");
    if (!(audio instanceof File)) throw new AiError("file_required", 400);
    if (audio.size > MAX_BYTES) throw new AiError("file_too_large", 413, "Audio files can be up to 25 MB.");
    const formatPrompt = form?.get("formatPrompt");
    request = await beginAiRequest(req, service, form?.get("tenantId"), "transcribe-audio");

    const transcript = (await transcribe(audio)).trim();
    if (!transcript) throw new AiError("empty_transcription", 422, "No speech was found in this recording.");

    let formattedNotes = transcript;
    if (typeof formatPrompt === "string" && formatPrompt.trim()) {
      formattedNotes = await chatCompletion([
        { role: "system", content: "You are a sermon notes formatter. You take raw speech transcripts and format them into clean, structured sermon notes." },
        { role: "user", content: `${formatPrompt.slice(0, 4000)}\n\nRaw transcript:\n${transcript}` },
      ]).catch(() => transcript);
    }
    return aiJson({ transcript, formattedNotes });
  } catch (err) {
    await failAiRequest(service, request);
    return aiErrorResponse("transcribe-audio", err);
  }
});
