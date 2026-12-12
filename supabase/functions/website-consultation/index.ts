import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { NotifyError, clip, detailsTable, notifyTeam, requireChurchStaff, teamCors, teamErrorResponse, teamJson } from "../_shared/team-notify.ts";

// 12 Dec 2026: was open to anyone (any church id, any text, written with the service
// key) and sent from an unverified domain. Now: staff of the church; input checked and
// capped; the request is saved even if the email cannot be sent.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: teamCors });
  if (req.method !== "POST") return teamJson({ error: "method_not_allowed" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
    const { tenant } = await requireChurchStaff(req, db, body?.tenantId);
    const contactName = clip(body?.contactName, 120);
    const email = clip(body?.email, 200);
    const phone = clip(body?.phone, 40);
    const churchName = clip(body?.churchName, 160) || tenant.name;
    const message = String(body?.message ?? "").trim().slice(0, 4000);
    if (!contactName || !EMAIL.test(email)) throw new NotifyError("invalid_input", 400, "Please give your name and a valid email.");

    const { error } = await db.from("website_consultation_requests").insert({
      tenant_id: tenant.id, contact_name: contactName, church_name: churchName, email, phone: phone || null, message: message || null,
    });
    if (error) throw error;

    let emailed = true;
    try {
      await notifyTeam(db, {
        subject: `New website consultation request - ${clip(churchName, 80)}`,
        replyTo: email,
        bodyHtml: `<h2 style="margin:0 0 16px;">New website consultation request</h2>${detailsTable([
          ["Contact", contactName], ["Church", churchName], ["Church ID", tenant.id], ["Email", email], ["Phone", phone], ["Message", message || "No message"],
        ])}`,
      });
    } catch (e) {
      emailed = false;
      console.error("website-consultation: saved, email not sent", e instanceof NotifyError ? e.code : e);
    }
    return teamJson({ success: true, emailed });
  } catch (err) {
    return teamErrorResponse("website-consultation", err);
  }
});
