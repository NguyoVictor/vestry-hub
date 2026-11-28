import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const initPath = "supabase/functions/initiate-subscription-stk/index.ts";
// Subscription payments moved to Vestry's IntaSend account (20261128090000); the
// IntaSend webhook confirms them (api_ref "sub_<attempt>"), the platform-Daraja
// subscription-payment-webhook was retired.
const webhookPath = "supabase/functions/intasend-webhook/index.ts";
const init = fs.existsSync(initPath) ? fs.readFileSync(initPath, "utf8") : "";
const webhook = fs.existsSync(webhookPath) ? fs.readFileSync(webhookPath, "utf8") : "";
const migrationFile = fs.readdirSync("supabase/migrations").find((f) => f.includes("p2_subscription_mpesa_foundation"));
const sql = migrationFile ? fs.readFileSync(path.join("supabase/migrations", migrationFile), "utf8") : "";
const billingFile = fs.readdirSync("supabase/migrations").find((f) => f.includes("billing_quotation_plans"));
const billing = billingFile ? fs.readFileSync(path.join("supabase/migrations", billingFile), "utf8") : "";

test("STK initiation derives amount from catalog, not client input", () => {
  assert.match(init, /subscription_catalog/);
  assert.match(init, /product_code/);
  assert.doesNotMatch(init, /const\s*\{[^}]*amount/);
  assert.match(init, /VESTRY_INTASEND_SECRET_KEY/);
  assert.match(init, /subscription_payment_attempts/);
  // The setup fee is decided on the server from the church's state, never by the browser.
  assert.match(init, /includeSetupFee\s*=\s*awaiting/);
  assert.doesNotMatch(init, /body\?\.include_setup_fee|body\.include_setup_fee/);
  assert.match(init, /mobile_tarrif:\s*"CUSTOMER-PAYS"/);
  assert.match(init, /ADMIN_ROLES/);
});

test("check action confirms only after the IntaSend status API verifies reference and amount", () => {
  assert.match(init, /\/payment\/status\//);
  assert.match(init, /verifyStatusReply\(st\.status, st\.json, subscriptionApiRef\(attempt\.id\), attempt\.expected_amount\)/);
  assert.match(init, /p_amount:\s*attempt\.expected_amount/);
  assert.match(init, /\.eq\("tenant_id", tenantId\)/);
});

test("downgrades are scheduled without lower-plan STK charge", () => {
  assert.match(init, /pending_plan/);
  assert.match(init, /downgrade_effective_at/);
  assert.match(init, /scheduled_downgrade/);
});

test("webhook applies exactly once through transactional server-authoritative RPC", () => {
  assert.match(webhook, /apply_subscription_payment_callback/);
  assert.match(sql, /create or replace function public\.apply_subscription_payment_callback/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /if v_attempt\.status = 'success'/i);
  assert.match(sql, /expected_amount/i);
  assert.match(sql, /billing_history/i);
});

test("IntaSend webhook verifies subscription payments with Vestry's key before applying", () => {
  assert.match(webhook, /apiRef\.startsWith\("sub_"\)/);
  assert.match(webhook, /VESTRY_INTASEND_SECRET_KEY/);
  assert.match(webhook, /verifyStatusReply\(status\.status, status\.json, apiRef, attempt\.expected_amount\)/);
  assert.match(webhook, /unauthorized/i);
  assert.ok(!fs.existsSync("supabase/functions/subscription-payment-webhook/index.ts"), "retired platform-Daraja webhook must stay removed");
});

test("billing: only NEW churches start awaiting payment; apply is service-role only", () => {
  assert.match(billing, /after insert on public\.tenants/i);
  assert.match(billing, /'pending_payment'/);
  assert.doesNotMatch(billing, /update public\.tenant_subscriptions set status\s*=\s*'pending_payment'/i);
  assert.match(billing, /revoke all on function public\.apply_subscription_payment_callback[^;]*from public, anon, authenticated/i);
  assert.match(billing, /set search_path = ''/);
  for (const [code, amount] of [["plan_normal", 10500], ["plan_growth", 13000], ["plan_pro", 16500], ["fee_setup", 10000]]) {
    assert.match(billing, new RegExp(`'${code}'[^\\n]*${amount}`));
  }
});
