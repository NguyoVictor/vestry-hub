import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { aiCors, aiErrorResponse, aiJson, AiError, beginAiRequest, chatCompletion, failAiRequest, type AiRequest } from "../_shared/ai.ts";

// Draft an email body. Was open to anyone with no sign-in and not counted;
// now staff of the church only, and metered like every AI request.
const SYSTEM = "You are a helpful church communications assistant. Generate a warm, professional, and faith-appropriate email for a church. Use the placeholder format {{first_name}} for personalization. Return only the email body text, no subject line, no preamble.";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: aiCors });
  if (req.method !== "POST") return aiJson({ error: "method_not_allowed" }, 405);

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
  let request: AiRequest | null = null;
  try {
    const { email_type, church_name, recipient_name, additional_context, tenant_id } = await req.json().catch(() => ({}));
    if (!email_type || !church_name) throw new AiError("email_type_and_church_name_required", 400);
    request = await beginAiRequest(req, service, tenant_id, "generate-ai-email");

    const clip = (v: unknown, n: number) => String(v ?? "").slice(0, n);
    const recipientLine = recipient_name ? `The recipient's name is ${clip(recipient_name, 120)}.` : "";
    const contextLine = additional_context ? `Additional context: ${clip(additional_context, 2000)}.` : "";
    const prompt = `Generate a ${clip(email_type, 80)} email for a church called ${clip(church_name, 160)}. ${recipientLine} ${contextLine} Make it warm, concise, and appropriate for a church audience. Use {{first_name}} for personalization where appropriate.`;

    const body = await chatCompletion([{ role: "system", content: SYSTEM }, { role: "user", content: prompt }], { maxTokens: 1024 });
    return aiJson({ body });
  } catch (err) {
    await failAiRequest(service, request);
    return aiErrorResponse("generate-ai-email", err);
  }
});
