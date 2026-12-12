// Queue church SMS (12 Dec 2026; replaces africastalking-sms). Staff of the church only.
//   POST { tenant_id, recipients: [{ phone, name?, first_name?, last_name? }], message }
//   POST { tenant_id, is_test: true }  → one test SMS to the signed-in person's own phone.
// Sent by process-sms-queue through the church's own Sozuri account. Vestry does not
// meter SMS (the church pays Sozuri); the job is queued with 0 credits, which still
// needs an active Vestry plan.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { authorizeTenantActor } from "../_shared/authorize-tenant-actor.ts";
import { kenyanMobile, smsText } from "../_shared/sozuri.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const MAX_RECIPIENTS = 5000;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const tenantId = typeof body?.tenant_id === "string" ? body.tenant_id : "";
    if (!tenantId) return json({ error: "tenant_id is required" }, 400);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });

    let actor: { userId: string | null; serviceRole: boolean };
    try {
      actor = await authorizeTenantActor(req, db, tenantId);
    } catch (e) {
      const forbidden = String(e).includes("forbidden");
      return json({ error: forbidden ? "forbidden" : "unauthorized" }, forbidden ? 403 : 401);
    }

    const { data: settings } = await db.from("sms_settings").select("is_configured, sozuri_key_secret_id").eq("tenant_id", tenantId).maybeSingle();
    if (!settings?.is_configured || !settings.sozuri_key_secret_id) {
      return json({ error: "sms_not_connected", message: "Connect your church's Sozuri account in Settings → Communications → SMS first." }, 409);
    }
    const { data: tenant } = await db.from("tenants").select("name").eq("id", tenantId).maybeSingle();
    const churchName = String(tenant?.name ?? "your church");

    const isTest = body?.is_test === true;
    let recipients: { phone: string; name: string; first_name: string; last_name: string }[];
    let message: string;
    if (isTest) {
      if (!actor.userId) return json({ error: "test_requires_user" }, 400);
      const { data: me } = await db.from("users").select("phone, first_name").eq("id", actor.userId).maybeSingle();
      const phone = kenyanMobile(me?.phone);
      if (!phone) return json({ error: "no_phone", message: "Add a Kenyan mobile number to your profile to receive the test SMS." }, 400);
      recipients = [{ phone, name: String(me?.first_name ?? "Admin"), first_name: String(me?.first_name ?? "Admin"), last_name: "" }];
      message = smsText(`This is a test SMS from ${churchName} via Vestry Hub.`);
    } else {
      message = smsText(body?.message);
      if (message.trim().length < 2) return json({ error: "message is required" }, 400);
      const seen = new Set<string>();
      recipients = (Array.isArray(body?.recipients) ? body.recipients : [])
        .map((r: Record<string, unknown>) => ({
          phone: kenyanMobile(r?.phone),
          name: String(r?.name ?? "").slice(0, 160),
          first_name: String(r?.first_name ?? "").slice(0, 80),
          last_name: String(r?.last_name ?? "").slice(0, 80),
        }))
        .filter((r: { phone: string }) => r.phone && !seen.has(r.phone) && seen.add(r.phone));
      if (recipients.length === 0) return json({ error: "No valid Kenyan mobile numbers found." }, 400);
      if (recipients.length > MAX_RECIPIENTS) return json({ error: `At most ${MAX_RECIPIENTS} recipients per message.` }, 400);
    }

    const { data: jobId, error: reserveError } = await db.rpc("reserve_communication_credits", {
      p_tenant_id: tenantId,
      p_channel: "sms",
      p_credits: 0,
      p_payload: { tenant_id: tenantId, message, is_test: isTest, church_name: churchName, recipients: recipients.length },
      p_scheduled_at: null,
    });
    if (reserveError || !jobId) {
      const inactive = /subscription/i.test(reserveError?.message ?? "");
      return json({ error: inactive ? "plan_inactive" : "queue_failed", message: inactive ? "SMS needs an active Vestry plan." : "Unable to queue SMS." }, inactive ? 402 : 500);
    }
    const rows = recipients.map((r) => ({
      job_id: jobId, tenant_id: tenantId, destination: r.phone,
      display_name: r.name || [r.first_name, r.last_name].filter(Boolean).join(" ") || null, payload: r,
    }));
    const { error: recipientError } = await db.from("communication_job_recipients").insert(rows);
    if (recipientError) {
      await db.rpc("release_communication_job", { p_job_id: jobId, p_reason: "recipient_setup_failed" });
      return json({ error: "Unable to queue recipients" }, 500);
    }
    return json({ ok: true, queued: true, job_id: jobId, recipient_count: rows.length }, 202);
  } catch (error) {
    console.error("sms-send failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "server_error" }, 500);
  }
});
