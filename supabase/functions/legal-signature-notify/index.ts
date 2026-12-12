import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { ADMIN_ROLES, NotifyError, clip, detailsTable, notifyTeam, requireChurchStaff, teamCors, teamErrorResponse, teamJson } from "../_shared/team-notify.ts";

// 12 Dec 2026: was open to anyone and emailed whatever the browser sent. Now: a church
// admin of the church, and the details come from the saved signature (legal_signatures).

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: teamCors });
  if (req.method !== "POST") return teamJson({ error: "method_not_allowed" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
    const { tenant } = await requireChurchStaff(req, db, body?.tenantId, ADMIN_ROLES);
    const agreementKey = clip(body?.agreementKey, 100);
    if (!agreementKey) throw new NotifyError("agreement_required", 400);

    const { data: sig } = await db.from("legal_signatures")
      .select("agreement_name, signer_name, signer_title, signer_email, signed_at, signature_type")
      .eq("tenant_id", tenant.id).eq("agreement_key", agreementKey).maybeSingle();
    if (!sig) throw new NotifyError("not_found", 404, "No signature was found for this agreement.");

    const signedAt = new Date(sig.signed_at).toLocaleString("en-GB", { timeZone: "Africa/Nairobi" });
    await notifyTeam(db, {
      subject: `[Legal Signature] ${clip(sig.agreement_name, 80)} - ${clip(tenant.name, 80)}`,
      replyTo: sig.signer_email,
      bodyHtml: `<h2 style="margin:0 0 16px;">Legal agreement signed</h2>${detailsTable([
        ["Agreement", sig.agreement_name], ["Church", tenant.name], ["Church ID", tenant.id],
        ["Signed by", sig.signer_name], ["Title", sig.signer_title], ["Email", sig.signer_email],
        ["Signature", sig.signature_type], ["Signed at (Nairobi)", signedAt],
      ])}<p style="margin-top:16px;color:#64748b;">Please keep this record for legal purposes.</p>`,
    });
    return teamJson({ success: true });
  } catch (err) {
    return teamErrorResponse("legal-signature-notify", err);
  }
});
