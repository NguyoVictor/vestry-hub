import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { getAuthenticatedTenantActor } from "../_shared/authorize-tenant-actor.ts";

// O2 (28 Nov): the "send_reminder" action emailed any address with any text and
// no sign-in (an open relay on Vestry's sender). The app never used it: Bible
// Explorer only calls "save_preference", and the preference is kept in the
// browser. Sending is removed until scheduled reminders are built (they would go
// through the metered email queue). "save_preference" now requires staff sign-in.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
  try {
    await getAuthenticatedTenantActor(req, db);
  } catch (e) {
    const forbidden = String(e).includes("forbidden");
    return json({ error: forbidden ? "forbidden" : "unauthorized" }, forbidden ? 403 : 401);
  }

  const body = await req.json().catch(() => ({}));
  if (body?.action === "save_preference") return json({ success: true, message: "Preference saved" });
  return json({ code: "not_available", error: "Emailed reading reminders are not available yet." }, 410);
});
