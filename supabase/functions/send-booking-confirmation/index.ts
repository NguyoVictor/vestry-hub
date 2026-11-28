import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { authorizeTenantActor } from "../_shared/authorize-tenant-actor.ts";
import { consumeMessageCredit, escapeHtml, refundMessageCredit, senderFrom } from "../_shared/message-allowance.ts";

// O2 (28 Nov): was unauthenticated and sent any text to any address or number
// (an open relay on Vestry's sender). Now: active staff of the church only; the
// recipient comes from the booking itself; the message counts against the
// church's monthly email / SMS allowance (20261128140000); staff text is escaped.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  try {
    const payload = await req.json().catch(() => ({}));
    const channel = String(payload?.channel ?? "");
    const bookingId = String(payload?.booking_id ?? "");
    const tenantId = String(payload?.tenant_id ?? "");
    const text = String(payload?.body ?? "").slice(0, 4000);
    if (!channel || !bookingId || !tenantId || !text.trim()) {
      return json({ code: "missing_fields", error: "channel, body, booking_id and tenant_id are required" }, 400);
    }
    if (channel !== "email" && channel !== "sms") return json({ code: "invalid_channel", error: "channel must be 'email' or 'sms'" }, 400);

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
    try {
      await authorizeTenantActor(req, db, tenantId);
    } catch (e) {
      const forbidden = String(e).includes("forbidden");
      return json({ error: forbidden ? "forbidden" : "unauthorized" }, forbidden ? 403 : 401);
    }

    const { data: booking } = await db.from("facility_bookings")
      .select("id, booker_email, external_email, booker_phone, external_phone")
      .eq("id", bookingId).eq("tenant_id", tenantId).maybeSingle();
    if (!booking) return json({ code: "not_found", error: "Booking not found." }, 404);
    const { data: tenant } = await db.from("tenants").select("name").eq("id", tenantId).maybeSingle();
    const churchName = tenant?.name || "Vestry Hub";

    if (channel === "email") {
      const to = String(booking.booker_email || booking.external_email || "").trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return json({ code: "no_recipient", error: "No email address on this booking." }, 400);
      const key = Deno.env.get("RESEND_API_KEY");
      if (!key) return json({ code: "config_error", error: "Email sending is not configured." }, 503);

      const refused = await consumeMessageCredit(db, tenantId, "email");
      if (refused) return json(refused, refused.status);
      // Staff text arrives with <br> for line breaks: escape everything, then restore only those.
      const html = escapeHtml(text).replace(/&lt;br\s*\/?&gt;/gi, "<br>").replace(/\n/g, "<br>");
      const subject = String(payload?.subject ?? "Booking Confirmation").replace(/[\r\n]/g, " ").slice(0, 200);
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: senderFrom(churchName), to: [to], subject, html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px"><p>${html}</p></div>` }),
      });
      if (!res.ok) {
        await refundMessageCredit(db, tenantId, "email");
        console.error("booking email: provider refused", res.status);
        return json({ code: "send_failed", error: "The email could not be sent." }, 502);
      }
      return json({ success: true, channel: "email", booking_id: bookingId });
    }

    const to = String(booking.booker_phone || booking.external_phone || "").trim();
    if (!to) return json({ code: "no_recipient", error: "No phone number on this booking." }, 400);
    const atKey = Deno.env.get("AT_API_KEY");
    const atUser = Deno.env.get("AT_USERNAME");
    if (!atKey || !atUser) return json({ code: "config_error", error: "SMS sending is not configured." }, 503);
    const refused = await consumeMessageCredit(db, tenantId, "sms");
    if (refused) return json(refused, refused.status);
    const res = await fetch("https://api.africastalking.com/version1/messaging", {
      method: "POST",
      headers: { apiKey: atKey, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ username: atUser, to, message: text.replace(/<br\s*\/?>/gi, "\n").slice(0, 900) }),
    });
    if (!res.ok) {
      await refundMessageCredit(db, tenantId, "sms");
      console.error("booking sms: provider refused", res.status);
      return json({ code: "send_failed", error: "The SMS could not be sent." }, 502);
    }
    return json({ success: true, channel: "sms", booking_id: bookingId });
  } catch (err) {
    console.error("send-booking-confirmation failed", err instanceof Error ? err.message : "unknown");
    return json({ error: "server_error" }, 500);
  }
});
