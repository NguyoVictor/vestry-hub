// SMS queue worker (rebuilt 12 Dec 2026 for Sozuri, one account per church). Called every
// minute by pg_cron with the Vault worker token (20261212130000). For each claimed job it
// reads the church's own Sozuri credentials from Vault and sends one message per
// recipient, with the recipient row id as the idempotency key so a retry never sends twice.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { isScheduledWorker } from "../_shared/worker-auth.ts";
import { churchSmsCreds, personalise, sozuriSend } from "../_shared/sozuri.ts";

type QueueMessage = { msg_id: number; read_ct: number; message: { job_id?: string } };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const now = () => new Date().toISOString();

Deno.serve(async (req: Request) => {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
  if (!(await isScheduledWorker(req, db))) return json({ error: "unauthorized" }, 401);

  const { data: messages, error: claimError } = await db.rpc("claim_communication_jobs", { p_channel: "sms", p_visibility_seconds: 180, p_batch_size: 10 });
  if (claimError) { console.error("process-sms-queue: claim failed", claimError.code); return json({ error: "claim_failed" }, 500); }

  const results: unknown[] = [];
  for (const qm of (messages || []) as QueueMessage[]) {
    const ack = () => db.rpc("ack_communication_job", { p_channel: "sms", p_msg_id: qm.msg_id });
    const jobId = qm.message?.job_id;
    if (!jobId) { await ack(); continue; }

    const { data: job } = await db.from("communication_jobs").select("*").eq("id", jobId).maybeSingle();
    if (!job || ["completed", "partial", "failed", "cancelled"].includes(job.status)) { await ack(); continue; }
    const attempt = (job.attempt_count || 0) + 1;
    await db.from("communication_jobs").update({ status: "processing", attempt_count: attempt, started_at: job.started_at || now(), updated_at: now() }).eq("id", jobId);

    const creds = await churchSmsCreds(db, String(job.tenant_id));
    if (!creds) {
      await db.rpc("release_communication_job", { p_job_id: jobId, p_reason: "sms_provider_not_configured" });
      await ack();
      results.push({ job_id: jobId, error: "sms_provider_not_configured" });
      continue;
    }

    const payload = (job.payload ?? {}) as { message?: string; is_test?: boolean; church_name?: string; recipients?: number };
    const churchName = String(payload.church_name || "your church");
    let { data: history } = await db.from("sms_history").select("id").eq("communication_job_id", jobId).maybeSingle();
    if (!history) {
      const inserted = await db.from("sms_history").insert({
        communication_job_id: jobId, tenant_id: job.tenant_id, message: payload.message || "",
        recipient_count: Number(payload.recipients) || 0, delivered_count: 0, failed_count: 0,
        status: "queued", cost: 0, currency: "KES", is_test: Boolean(payload.is_test),
      }).select("id").single();
      history = inserted.data;
    }

    const { data: rows } = await db.from("communication_job_recipients").select("*")
      .eq("job_id", jobId).neq("status", "sent").neq("status", "failed").order("created_at", { ascending: true });

    let transient = false;
    for (const row of rows || []) {
      await db.from("communication_job_recipients").update({ status: "processing", attempt_count: (row.attempt_count || 0) + 1, updated_at: now() }).eq("id", row.id);
      const text = personalise(String(payload.message || ""), row.payload || {}, churchName);
      const sent = await sozuriSend(creds, row.destination, text, String(row.id));
      if (sent.ok) {
        await db.from("communication_job_recipients").update({ status: "sent", provider_ref: sent.messageId, last_error: null, sent_at: now(), updated_at: now() }).eq("id", row.id);
        if (history?.id) await db.from("sms_recipients").insert({ sms_history_id: history.id, tenant_id: job.tenant_id, at_message_id: sent.messageId, phone_number: row.destination, status: "sent" });
      } else if (sent.transient) {
        transient = true;
        await db.from("communication_job_recipients").update({ status: "pending", last_error: sent.reason, updated_at: now() }).eq("id", row.id);
      } else {
        await db.from("communication_job_recipients").update({ status: "failed", last_error: sent.reason, updated_at: now() }).eq("id", row.id);
        if (history?.id) await db.from("sms_recipients").insert({ sms_history_id: history.id, tenant_id: job.tenant_id, phone_number: row.destination, status: "failed", failure_reason: sent.reason.slice(0, 250) });
      }
    }

    if (transient && attempt < (job.max_attempts || 5)) {
      await db.from("communication_jobs").update({ status: "queued", last_error: "transient_provider_failure", updated_at: now() }).eq("id", jobId);
      results.push({ job_id: jobId, retry: true });
      continue; // not acked: the queue hands it back after the visibility timeout
    }
    if (transient) {
      await db.from("communication_job_recipients").update({ status: "failed", last_error: "retry_limit_reached", updated_at: now() }).eq("job_id", jobId).neq("status", "sent");
    }

    const { count: sentCount } = await db.from("communication_job_recipients").select("id", { count: "exact", head: true }).eq("job_id", jobId).eq("status", "sent");
    const { count: failedCount } = await db.from("communication_job_recipients").select("id", { count: "exact", head: true }).eq("job_id", jobId).eq("status", "failed");
    await db.rpc("finalize_communication_job", {
      p_job_id: jobId, p_delivered_count: sentCount || 0, p_failed_count: failedCount || 0,
      p_provider_ref: null, p_last_error: failedCount ? "one_or_more_recipients_failed" : null,
    });
    if (history?.id) {
      await db.from("sms_history").update({
        delivered_count: sentCount || 0, failed_count: failedCount || 0,
        status: failedCount ? ((sentCount || 0) > 0 ? "partial" : "failed") : "sent", sent_at: now(),
      }).eq("id", history.id);
    }
    await ack();
    results.push({ job_id: jobId, sent: sentCount || 0, failed: failedCount || 0 });
  }
  return json({ ok: true, processed: results.length, results });
});
