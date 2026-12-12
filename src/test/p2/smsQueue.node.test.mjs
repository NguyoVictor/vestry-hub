import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// SMS on Sozuri, one account per church (rebuilt 12 Dec 2026; Africa's Talking removed).
const read = (p) => fs.readFileSync(p, "utf8");
const enqueue = read("supabase/functions/sms-send/index.ts");
const connect = read("supabase/functions/sms-connect/index.ts");
const worker = read("supabase/functions/process-sms-queue/index.ts");
const hook = read("supabase/functions/sozuri-delivery-webhook/index.ts");
const shared = read("supabase/functions/_shared/sozuri.ts");
const config = read("supabase/config.toml");
const migration = read("supabase/migrations/20261212130000_sms_sozuri_per_church.sql");

test("sms-send authorizes church staff and only enqueues (0 credits: churches pay Sozuri)", () => {
  assert.match(enqueue, /authorizeTenantActor/);
  assert.match(enqueue, /p_credits: 0/);
  assert.match(enqueue, /communication_job_recipients/);
  assert.doesNotMatch(enqueue, /sozuri\.net/);
  assert.match(enqueue, /select\("phone, first_name"\)\.eq\("id", actor\.userId\)/); // test SMS goes to the sender's own phone
  assert.doesNotMatch(enqueue, /admin_phone/);
});

test("sms-connect: church admins only, key checked with Sozuri, stored in Vault, never returned", () => {
  assert.match(connect, /\["super_admin", "church_admin"\]/);
  assert.match(connect, /sozuriAuthTest\(project, apiKey\)/);
  assert.match(connect, /sms_store_credentials/);
  assert.doesNotMatch(connect, /reply\(\{[^}]*api_key/);
});

test("worker sends with the church's own Vault credentials, one idempotent request per recipient", () => {
  assert.match(worker, /isScheduledWorker\(req, db\)/);
  assert.match(worker, /churchSmsCreds\(db, String\(job\.tenant_id\)\)/);
  assert.match(worker, /sozuriSend\(creds, row\.destination, text, String\(row\.id\)\)/);
  for (const rpc of ["claim_communication_jobs", "finalize_communication_job", "ack_communication_job"]) assert.match(worker, new RegExp(rpc));
  assert.match(worker, /retry_limit_reached/);
  assert.match(shared, /"Idempotency-Key": idempotencyKey/);
  assert.match(config, /\[functions\.process-sms-queue\][\s\S]*?verify_jwt\s*=\s*false/);
});

test("delivery reports are accepted only with the church's valid Sozuri signature", () => {
  assert.match(hook, /sms_signing_secret_for_tenant/);
  assert.match(hook, /verifySozuriSignature\(req\.headers\.get\("x-sozuri-signature"\), raw, secret\)/);
  assert.match(hook, /\.eq\("tenant_id", church\)\.eq\("at_message_id", messageId\)/);
  assert.match(config, /\[functions\.sozuri-delivery-webhook\][\s\S]*?verify_jwt\s*=\s*false/);
});

test("keys live in Vault; browser cannot write SMS settings; Africa's Talking is gone", () => {
  assert.match(migration, /revoke insert, update, delete on public\.sms_settings from anon, authenticated/);
  assert.match(migration, /drop column if exists at_api_key/);
  assert.match(migration, /grant execute on function public\.sms_store_credentials[\s\S]*?to service_role/);
  assert.match(migration, /grant execute on function public\.sms_connection_status\(text\) to authenticated/);
  for (const fn of ["africastalking-sms", "africastalking-balance", "africastalking-delivery-webhook", "at-sms"]) {
    assert.equal(fs.existsSync(`supabase/functions/${fn}`), false, fn);
  }
  for (const f of ["send-member-welcome", "send-booking-confirmation"]) assert.doesNotMatch(read(`supabase/functions/${f}/index.ts`), /africastalking|AT_API_KEY/, f);
});
