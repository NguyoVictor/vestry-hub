// Scheduled recheck of M-Pesa payments that IntaSend reported COMPLETE but
// whose status-API verification failed at that moment (19 Dec 2026).
//
// IntaSend's status API refused the webhook's immediate verification (HTTP 403)
// for both live payments so far (24 Nov, 19 Dec); minutes later the same call
// succeeds. Without this, every gift and Vestry top-up stayed "pending" until a
// staff member pressed Recheck. Called every minute by pg_cron with the Vault
// worker token (20261219090000). It only ever CONFIRMS, and only after the
// same verification the webhook uses (state COMPLETE, our api_ref, amount),
// with the same key: the church's own key for gifts, Vestry's key for
// subscriptions/top-ups. Only payments with a rejected COMPLETE event from the
// last 48 hours are looked at, so abandoned prompts are never polled.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { intasendPost, verifyStatusReply } from "../_shared/intasend.ts";
import { isScheduledWorker } from "../_shared/worker-auth.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const WINDOW_MS = 48 * 3600 * 1000;
const MAX_PER_RUN = 25;

Deno.serve(async (req: Request) => {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "not_configured" }, 503);
  const db = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  if (!(await isScheduledWorker(req, db))) return json({ error: "unauthorized" }, 401);

  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const { data: events, error: evError } = await db.from("payment_events")
    .select("invoice_id, api_ref")
    .eq("provider", "intasend").eq("state", "COMPLETE").eq("outcome", "rejected")
    .gte("received_at", since)
    .order("received_at", { ascending: false })
    .limit(MAX_PER_RUN);
  if (evError) { console.error("payments-recheck: events query failed", evError.code); return json({ error: "query_failed" }, 500); }

  const log = (invoiceId: string, apiRef: string, tenantId: string | null, outcome: string, detail: string) =>
    db.from("payment_events").upsert(
      { provider: "intasend", invoice_id: invoiceId, state: "RECHECK_COMPLETE", api_ref: apiRef, tenant_id: tenantId, outcome, detail: detail.slice(0, 500) },
      { onConflict: "provider,invoice_id,state", ignoreDuplicates: false },
    );

  let confirmed = 0, stillPending = 0, skipped = 0;
  for (const ev of events ?? []) {
    const invoiceId = String(ev.invoice_id ?? "");
    const apiRef = String(ev.api_ref ?? "");
    if (!invoiceId || !apiRef) { skipped++; continue; }

    if (apiRef.startsWith("sub_")) {
      // Vestry subscription / top-up, paid into Vestry's own IntaSend account.
      const attemptId = apiRef.slice(4);
      if (!/^[0-9a-f-]{36}$/i.test(attemptId)) { skipped++; continue; }
      const { data: attempt } = await db.from("subscription_payment_attempts")
        .select("id, tenant_id, status, expected_amount").eq("id", attemptId).eq("checkout_request_id", invoiceId).maybeSingle();
      if (!attempt || attempt.status !== "pending") { skipped++; continue; }
      const vestryKey = Deno.env.get("VESTRY_INTASEND_SECRET_KEY") ?? "";
      if (!vestryKey) { skipped++; continue; }
      const status = await intasendPost("/payment/status/", vestryKey, { invoice_id: invoiceId });
      const verdict = verifyStatusReply(status.status, status.json, apiRef, attempt.expected_amount);
      if (!verdict.ok) { stillPending++; await log(invoiceId, apiRef, attempt.tenant_id, "rejected", `recheck: ${verdict.reason}`); continue; }
      const { error } = await db.rpc("apply_subscription_payment_callback", { p_checkout_request_id: invoiceId, p_result_code: 0, p_result_desc: "COMPLETE",
        p_amount: attempt.expected_amount, p_receipt: verdict.receipt, p_phone: null, p_raw_callback: {} });
      if (error) { console.error("payments-recheck: subscription apply failed", error.code); stillPending++; continue; }
      confirmed++;
      await log(invoiceId, apiRef, attempt.tenant_id, "applied", "scheduled recheck: subscription confirmed");
      continue;
    }

    // Church gift, paid into the church's own IntaSend account.
    const { data: gift } = await db.from("giving_records")
      .select("id, tenant_id, amount, payment_status, intasend_invoice_id, payment_provider")
      .eq("id", apiRef).eq("intasend_invoice_id", invoiceId).maybeSingle();
    if (!gift || gift.payment_provider !== "intasend" || gift.payment_status !== "pending") { skipped++; continue; }
    const { data: secret } = await db.rpc("intasend_secret_for_tenant", { p_tenant_id: gift.tenant_id });
    if (typeof secret !== "string" || !secret) { skipped++; continue; }
    const status = await intasendPost("/payment/status/", secret, { invoice_id: invoiceId });
    const verdict = verifyStatusReply(status.status, status.json, gift.id, gift.amount);
    if (!verdict.ok) { stillPending++; await log(invoiceId, apiRef, gift.tenant_id, "rejected", `recheck: ${verdict.reason}`); continue; }
    const update: Record<string, unknown> = { payment_status: "confirmed" };
    if (verdict.receipt) update.mpesa_receipt = verdict.receipt;
    const { data: changed, error } = await db.from("giving_records").update(update)
      .eq("id", gift.id).eq("payment_status", "pending").select("id");
    if (error) { console.error("payments-recheck: gift update failed", error.code); stillPending++; continue; }
    if (changed?.length) {
      confirmed++;
      await log(invoiceId, apiRef, gift.tenant_id, "applied", "scheduled recheck: pending → confirmed");
    } else skipped++;
  }

  if (confirmed || stillPending) console.log(`payments-recheck: confirmed=${confirmed} still_pending=${stillPending} skipped=${skipped}`);
  return json({ ok: true, confirmed, still_pending: stillPending, skipped });
});
