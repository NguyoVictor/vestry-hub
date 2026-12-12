import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { authorizeTenantActor } from "../_shared/authorize-tenant-actor.ts";

// 12 Dec 2026 (before live email): a test email goes only to the signed-in person's own
// address; attachments must be this church's uploads in church-assets; sizes are capped.
const MAX_RECIPIENTS = 5000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function cleanAttachments(list: unknown, tenantId: string): { name: string; url: string }[] | null {
  if (!Array.isArray(list) || list.length === 0) return [];
  if (list.length > 5) return null;
  const prefix = `${(Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "")}/storage/v1/object/public/church-assets/${tenantId}/email-attachments/`;
  const out: { name: string; url: string }[] = [];
  for (const a of list) {
    const url = String((a as { url?: unknown })?.url ?? "");
    if (!url.startsWith(prefix) || url.includes("..")) return null;
    out.push({ name: String((a as { name?: unknown })?.name ?? "attachment").replace(/[\r\n/\\]/g, " ").slice(0, 120), url });
  }
  return out;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json" },
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const payload = await req.json();
    const {
      tenant_id,
      channel = "email",
      subject,
      body,
      recipients,
      attachments = [],
      is_test = false,
      admin_email,
      admin_first_name,
      schedule_at,
      event_data,
      giving_data,
    } = payload;

    if (!tenant_id) return json({ error: "tenant_id is required" }, 400);
    if (channel !== "email") return json({ error: "send-communication only accepts email jobs" }, 400);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { autoRefreshToken: false, persistSession: false } },
    );

    let actor: { userId: string | null; serviceRole: boolean };
    try {
      actor = await authorizeTenantActor(req, supabase, tenant_id);
    } catch (error) {
      return json({ error: String(error).includes("forbidden") ? "forbidden" : "unauthorized" }, String(error).includes("forbidden") ? 403 : 401);
    }

    // A test email goes to the person sending it, never to an address from the request.
    let testRecipient: { email: string; first_name: string; name: string } | null = null;
    if (is_test) {
      if (!actor.userId) return json({ error: "test_requires_user" }, 400);
      const { data: me } = await supabase.from("users").select("email, first_name").eq("id", actor.userId).maybeSingle();
      if (!me?.email) return json({ error: "Your account has no email address." }, 400);
      testRecipient = { email: String(me.email).trim().toLowerCase(), first_name: me.first_name || "Admin", name: me.first_name || "Admin" };
    }
    void admin_email;

    const normalizedRecipients = testRecipient ? [testRecipient]
      : (Array.isArray(recipients) ? recipients : [])
          .filter((recipient) => recipient?.email && EMAIL.test(String(recipient.email).trim()))
          .map((recipient) => ({
            email: String(recipient.email).trim().toLowerCase(),
            first_name: String(recipient.first_name ?? "").slice(0, 80),
            last_name: String(recipient.last_name ?? "").slice(0, 80),
            name: String(recipient.name ?? "").slice(0, 160),
          }));

    if (normalizedRecipients.length === 0) return json({ error: "recipients array is required" }, 400);
    if (normalizedRecipients.length > MAX_RECIPIENTS) return json({ error: `At most ${MAX_RECIPIENTS} recipients per message.` }, 400);
    if (!is_test && (!subject || !body)) return json({ error: "subject and body are required" }, 400);
    if (String(subject ?? "").length > 300 || String(body ?? "").length > 50000) return json({ error: "The subject or message is too long." }, 400);
    const cleanFiles = cleanAttachments(attachments, String(tenant_id));
    if (cleanFiles === null) return json({ error: "Attachments must be files uploaded from this church (at most 5)." }, 400);
    if (schedule_at && isNaN(Date.parse(String(schedule_at)))) return json({ error: "schedule_at is not a valid date" }, 400);

    const queuedPayload = {
      tenant_id,
      channel: "email",
      subject: is_test ? "Test Email - Vestry Hub" : subject,
      body: is_test ? null : body,
      recipients: normalizedRecipients,
      attachments: cleanFiles,
      is_test: Boolean(is_test),
      admin_first_name: testRecipient?.first_name ?? admin_first_name ?? null,
      event_data: event_data || null,
      giving_data: giving_data || null,
    };

    const credits = is_test ? 0 : normalizedRecipients.length;
    const { data: jobId, error: reserveError } = await supabase.rpc("reserve_communication_credits", {
      p_tenant_id: tenant_id,
      p_channel: "email",
      p_credits: credits,
      p_payload: queuedPayload,
      p_scheduled_at: schedule_at || null,
    });

    if (reserveError || !jobId) {
      const message = reserveError?.message || "Unable to queue email";
      const limitReached = /credit limit/i.test(message);
      return json({ error: limitReached ? "Email credit limit reached. Top up to continue." : message, limit_reached: limitReached }, limitReached ? 402 : 500);
    }

    const recipientRows = normalizedRecipients.map((recipient) => ({
      job_id: jobId,
      tenant_id,
      destination: recipient.email,
      display_name: recipient.name || [recipient.first_name, recipient.last_name].filter(Boolean).join(" ") || null,
      payload: recipient,
    }));
    const { error: recipientsError } = await supabase.from("communication_job_recipients").insert(recipientRows);
    if (recipientsError) {
      await supabase.rpc("release_communication_job", { p_job_id: jobId, p_reason: `recipient_setup_failed:${recipientsError.message}` });
      return json({ error: "Unable to queue recipients" }, 500);
    }

    return json({ ok: true, queued: true, job_id: jobId, recipient_count: normalizedRecipients.length, scheduled: Boolean(schedule_at) }, 202);
  } catch (error) {
    return json({ error: String(error) }, 500);
  }
});
