// Sozuri delivery reports (12 Dec 2026). verify_jwt = false: Sozuri calls it directly.
// Each church pastes its own URL (…?church=<tenant id>) into Sozuri → Manage API →
// Callback URLs, and its signing secret (szs_…) into Vestry. Every report must carry a
// valid X-Sozuri-Signature for that church; unsigned or stale reports are ignored.
// Always answers 200 quickly (Sozuri does not retry and waits at most 8 seconds).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { deliveryStatus, verifySozuriSignature } from "../_shared/sozuri.ts";

const ok = (body: Record<string, unknown> = { ok: true }) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const UUIDISH = /^[0-9a-f-]{36}$/i;

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const church = new URL(req.url).searchParams.get("church") ?? "";
  const raw = await req.text();
  if (!UUIDISH.test(church) || raw.length > 10_000) return ok({ ok: false });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: secret } = await db.rpc("sms_signing_secret_for_tenant", { p_tenant_id: church });
  if (typeof secret !== "string" || !(await verifySozuriSignature(req.headers.get("x-sozuri-signature"), raw, secret))) {
    console.warn("sozuri-delivery-webhook: report rejected (signature)");
    return ok({ ok: false });
  }

  let report: Record<string, unknown>;
  try { report = JSON.parse(raw); } catch { return ok({ ok: false }); }
  const messageId = String(report.messageId ?? "");
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(messageId)) return ok({ ok: false });

  const status = deliveryStatus(report.status);
  const update: Record<string, unknown> = { status, network_code: String(report.network ?? "").slice(0, 40) || null };
  if (status === "delivered") update.delivered_at = new Date().toISOString();
  if (status === "failed") update.failure_reason = String(report.status ?? "failed").slice(0, 120);
  const { error } = await db.from("sms_recipients").update(update).eq("tenant_id", church).eq("at_message_id", messageId);
  if (error) console.error("sozuri-delivery-webhook: update failed", error.code);
  return ok();
});
