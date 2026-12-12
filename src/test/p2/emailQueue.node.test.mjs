import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const enqueue = fs.readFileSync("supabase/functions/send-communication/index.ts", "utf8");
const workerPath = "supabase/functions/process-email-queue/index.ts";
const worker = fs.existsSync(workerPath) ? fs.readFileSync(workerPath, "utf8") : "";
const automations = fs.readFileSync("supabase/functions/process-email-automations/index.ts", "utf8");

test("send-communication only authorizes, reserves and enqueues", () => {
  assert.match(enqueue, /authorizeTenantActor/);
  assert.match(enqueue, /reserve_communication_credits/);
  assert.ok(enqueue.includes("}, 202);"));
  assert.doesNotMatch(enqueue, /api\.resend\.com/);
});

test("email worker owns provider delivery and idempotent queue lifecycle", () => {
  assert.match(worker, /claim_communication_jobs/);
  assert.match(worker, /api\.resend\.com/);
  assert.match(worker, /communication_job_recipients/);
  assert.match(worker, /finalize_communication_job/);
  assert.match(worker, /ack_communication_job/);
  assert.match(worker, /read_ct|attempt_count/);
});

test("scheduled automations enter the same queue path", () => {
  assert.match(automations, /functions\/v1\/send-communication/);
  assert.doesNotMatch(automations, /api\.resend\.com/);
});

test('email worker authenticates scheduled calls with a dedicated Vault worker token instead of JWT gateway auth', () => {
  const config = fs.readFileSync('supabase/config.toml', 'utf8');
  const workerAuth = fs.readFileSync('supabase/functions/_shared/worker-auth.ts', 'utf8');
  assert.match(worker, /isScheduledWorker\(req, supabase\)/);
  assert.match(workerAuth, /x-vestry-worker-token/);
  assert.match(workerAuth, /internal_worker_auth/);
  assert.match(automations, /isScheduledWorker\(req, supabase\)/);
  const cron = fs.readFileSync('supabase/migrations/20261212120000_email_queue_cron_own_project.sql', 'utf8');
  assert.match(cron, /vestry_functions_base_url/);
  assert.doesNotMatch(cron.replace(/^--.*$/gm, ''), /crjdsxxkspvdwknrmijs/); // no hard-coded project
  assert.match(config, /\[functions\.process-email-queue\][\s\S]*?verify_jwt\s*=\s*false/);
});

test("12 Dec: test emails go to the sender, attachments are the church's own, text is escaped", () => {
  assert.match(enqueue, /test_requires_user/);
  assert.match(enqueue, /from\("users"\)\.select\("email, first_name"\)\.eq\("id", actor\.userId\)/);
  assert.doesNotMatch(enqueue, /admin_email \? \[/);
  assert.match(enqueue, /church-assets\/\$\{tenantId\}\/email-attachments\//);
  assert.match(enqueue, /MAX_RECIPIENTS/);
  assert.match(worker, /escapeHtml\(replacePlaceholders\(payload\.body/);
  assert.match(worker, /from: senderFrom\(churchName\)/);
  assert.match(worker, /church-assets\/\$\{job\.tenant_id\}\/email-attachments\//);
});
