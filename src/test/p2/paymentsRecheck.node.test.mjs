import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// 19 Dec 2026: IntaSend's status API refused the webhook's immediate check
// (403) on both live payments, leaving paid gifts "pending". A scheduled job
// rechecks them with the same verification and the same keys.
const fn = fs.readFileSync("supabase/functions/payments-recheck/index.ts", "utf8");
const mig = fs.readFileSync("supabase/migrations/20261219090000_payments_recheck_job.sql", "utf8");
const config = fs.readFileSync("supabase/config.toml", "utf8");
const give = fs.readFileSync("src/pages/member/MemberGive.tsx", "utf8");

test("only the scheduler can run it", () => {
  assert.match(fn, /if \(!\(await isScheduledWorker\(req, db\)\)\) return json\(\{ error: "unauthorized" \}, 401\)/);
  assert.match(config, /\[functions\.payments-recheck\]\s*\nverify_jwt = false/);
});

test("it only confirms after the webhook's own verification", () => {
  assert.equal((fn.match(/verifyStatusReply\(/g) || []).length, 2);
  assert.match(fn, /intasend_secret_for_tenant", \{ p_tenant_id: gift\.tenant_id \}/);
  assert.match(fn, /VESTRY_INTASEND_SECRET_KEY/);
  assert.match(fn, /\.eq\("id", apiRef\)\.eq\("intasend_invoice_id", invoiceId\)/);
  assert.match(fn, /\.eq\("payment_status", "pending"\)\.select\("id"\)/);
  assert.doesNotMatch(fn, /payment_status: "(failed|cancelled)"/);
});

test("it only looks at recent COMPLETE events that failed verification", () => {
  assert.match(fn, /\.eq\("state", "COMPLETE"\)\.eq\("outcome", "rejected"\)/);
  assert.match(fn, /WINDOW_MS = 48 \* 3600 \* 1000/);
});

test("runs every minute through the allow-listed caller", () => {
  assert.match(mig, /'process-sms-queue', 'payments-recheck'\)/);
  assert.match(mig, /cron\.schedule\('payments-recheck', '\* \* \* \* \*'/);
  assert.match(mig, /revoke all on function private\.invoke_queue_worker\(text\) from public, anon, authenticated/);
});

test("the member page keeps checking after the prompt timer runs out", () => {
  assert.match(give, /stkPushState\.terminalState !== 'expired'\) return;/);
  assert.match(give, /waitingLonger \? 5000 : 2000/);
});
