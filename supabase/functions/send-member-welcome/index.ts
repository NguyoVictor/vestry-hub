import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { buildBrandedEmail } from "../_shared/branded-email.ts";
import { authorizeTenantActor } from "../_shared/authorize-tenant-actor.ts";
import { appOrigin, consumeMessageCredit, escapeHtml, refundMessageCredit, senderFrom } from "../_shared/message-allowance.ts";

// O2 (28 Nov): was unauthenticated, looked a member up by id in ANY church and,
// with no provider configured, returned that member's name and email. Now: active
// staff of the church only; the member must belong to that church; the message
// counts against the monthly email / SMS allowance (20261128140000); names escaped.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const memberId = String(body?.memberId ?? "");
    const tenantId = String(body?.tenantId ?? "");
    const channel = body?.channel === "sms" ? "sms" : "email";
    if (!memberId || !tenantId) return json({ error: "missing_fields" }, 400);

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
    try {
      await authorizeTenantActor(req, db, tenantId);
    } catch (e) {
      const forbidden = String(e).includes("forbidden");
      return json({ error: forbidden ? "forbidden" : "unauthorized" }, forbidden ? 403 : 401);
    }

    const [{ data: member }, { data: tenant }] = await Promise.all([
      db.from("members").select("first_name, last_name, email, phone").eq("id", memberId).eq("tenant_id", tenantId).maybeSingle(),
      db.from("tenants").select("name, church_code").eq("id", tenantId).maybeSingle(),
    ]);
    if (!member || !tenant) return json({ error: "not_found" }, 404);

    const loginUrl = `${appOrigin()}/member/login?code=${encodeURIComponent(String(tenant.church_code ?? ""))}`;
    // Shown to staff so they can pass the details on by hand when sending is not possible.
    const manual = { memberName: `${member.first_name ?? ""} ${member.last_name ?? ""}`.trim(), email: member.email, churchCode: tenant.church_code, loginUrl };

    if (channel === "email") {
      if (!member.email) return json({ code: "no_recipient", error: "This member has no email address." }, 400);
      const key = Deno.env.get("RESEND_API_KEY");
      if (!key) return json({ success: false, no_provider: true, details: manual });
      const refused = await consumeMessageCredit(db, tenantId, "email");
      if (refused) return json({ ...refused, details: manual }, refused.status);

      const church = escapeHtml(tenant.name);
      const subject = `Welcome to ${String(tenant.name ?? "").replace(/[\r\n]/g, " ")}: your member portal access`;
      const bodyHtml = `
        <p>Hi ${escapeHtml(member.first_name)},</p>
        <p>Welcome to <strong>${church}</strong>! Your member account has been created.</p>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:20px;text-align:center;margin:24px 0;">
          <p style="color:#64748b;font-size:13px;margin:0 0 8px;">Your Church Access Code</p>
          <p style="font-size:28px;font-weight:700;font-family:monospace;letter-spacing:4px;color:#4F46E5;margin:0;">${escapeHtml(tenant.church_code)}</p>
        </div>
        <p>Use your email <strong>${escapeHtml(member.email)}</strong> to sign in.</p>
      `;
      const html = await buildBrandedEmail({ tenantId, churchName: tenant.name, subject, bodyHtml, ctaLabel: "Sign In to Member Portal", ctaUrl: loginUrl, supabaseClient: db });
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: senderFrom(tenant.name), to: [member.email], subject, html }),
      });
      if (!res.ok) {
        await refundMessageCredit(db, tenantId, "email");
        console.error("member welcome email: provider refused", res.status);
        return json({ success: false, error: "send_failed", details: manual }, 502);
      }
      return json({ success: true });
    }

    if (!member.phone) return json({ code: "no_recipient", error: "This member has no phone number." }, 400);
    const atKey = Deno.env.get("AT_API_KEY");
    const atUser = Deno.env.get("AT_USERNAME");
    if (!atKey || !atUser) return json({ success: false, no_provider: true, details: manual });
    const refused = await consumeMessageCredit(db, tenantId, "sms");
    if (refused) return json({ ...refused, details: manual }, refused.status);
    const message = `Welcome to ${tenant.name}! Your church access code is: ${tenant.church_code}. Sign in at ${loginUrl}`;
    const res = await fetch("https://api.africastalking.com/version1/messaging", {
      method: "POST",
      headers: { apiKey: atKey, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ username: atUser, to: member.phone, message }),
    });
    if (!res.ok) {
      await refundMessageCredit(db, tenantId, "sms");
      return json({ success: false, error: "send_failed", details: manual }, 502);
    }
    return json({ success: true });
  } catch (err) {
    console.error("send-member-welcome failed", err instanceof Error ? err.message : "unknown");
    return json({ error: "server_error" }, 500);
  }
});
