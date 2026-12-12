import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { ADMIN_ROLES, clip, detailsTable, notifyTeam, requireChurchStaff, teamCors, teamErrorResponse, teamJson } from "../_shared/team-notify.ts";

// 12 Dec 2026: was open to anyone and emailed whatever the browser sent. Now: a church
// admin of the church; the church and the admin's name and email come from the database.

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: teamCors });
  if (req.method !== "POST") return teamJson({ error: "method_not_allowed" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
    const { tenant, person } = await requireChurchStaff(req, db, body?.tenantId, ADMIN_ROLES);
    const submittedAt = new Date().toLocaleString("en-GB", { timeZone: "Africa/Nairobi" });
    await notifyTeam(db, {
      subject: `[Data Download Request] - ${clip(tenant.name, 80)}`,
      replyTo: person.email,
      bodyHtml: `<h2 style="margin:0 0 16px;">Data download request</h2>${detailsTable([
        ["Church", tenant.name], ["Church ID", tenant.id], ["Admin", person.name], ["Admin email", person.email],
        ["Phone", person.phone], ["Submitted at (Nairobi)", submittedAt],
      ])}<p style="margin-top:16px;color:#ef4444;font-weight:600;">Action required: contact the admin personally to verify their identity before processing this request.</p>`,
    });
    return teamJson({ success: true });
  } catch (err) {
    return teamErrorResponse("data-download-request", err);
  }
});
