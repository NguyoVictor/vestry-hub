import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { aiCors, aiErrorResponse, aiJson, AiError, beginAiRequest, chatCompletion, failAiRequest, type AiRequest } from "../_shared/ai.ts";

// General text generation (AI Tools, Bible insights). Staff only, metered; the
// model is chosen on the server (a `model` field in the request is ignored).
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: aiCors });
  if (req.method !== "POST") return aiJson({ error: "method_not_allowed" }, 405);

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
  let request: AiRequest | null = null;
  try {
    const body = await req.json().catch(() => ({}));
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) throw new AiError("prompt_required", 400);
    request = await beginAiRequest(req, service, body.tenant_id, "generate-ai-content");
    const content = await chatCompletion([{ role: "user", content: prompt.slice(0, 24000) }]);
    return aiJson({ content });
  } catch (err) {
    await failAiRequest(service, request);
    return aiErrorResponse("generate-ai-content", err);
  }
});
