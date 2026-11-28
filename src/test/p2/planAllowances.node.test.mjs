import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// O1 monthly allowances (20261128120000, docs/recovery/PRO_PLAN_OBJECTIVES.md).
const file = fs.readdirSync("supabase/migrations").find((f) => f.includes("plan_allowances"));
const sql = file ? fs.readFileSync(path.join("supabase/migrations", file), "utf8") : "";
const init = fs.readFileSync("supabase/functions/initiate-subscription-stk/index.ts", "utf8");

test("the old monthly job that extended paid periods without payment is gone", () => {
  assert.ok(sql, "plan_allowances migration missing");
  assert.ok(!fs.existsSync("supabase/functions/reset-monthly-credits"));
  assert.ok(!fs.existsSync("supabase/functions/reset-email-quota"));
  assert.match(sql, /cron\.unschedule/);
  assert.match(sql, /reset-monthly-credits/);
  const reset = sql.slice(sql.indexOf("function private.reset_due_usage"), sql.indexOf("cron.schedule('reset-plan-usage'"));
  assert.ok(reset.length > 100);
  assert.doesNotMatch(reset, /current_period_end\s*=/, "usage reset must never move the paid period");
});

test("AI credits: service role only, Pro plan only, rate limited, refused when lapsed", () => {
  const fn = sql.slice(sql.indexOf("function public.reserve_ai_request"), sql.indexOf("function public.release_ai_request"));
  assert.match(fn, /security definer/);
  assert.match(fn, /set search_path = ''/);
  assert.match(fn, /ai_rate_limit/);
  assert.match(fn, /coalesce\(v_sub\.ai_credits, 0\) <= 0/, "a leftover top-up must not unlock AI on a non-Pro plan");
  assert.match(fn, /subscription_usable/);
  assert.match(sql, /revoke all on function public\.reserve_ai_request\(text, text, text\) from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.reserve_ai_request\(text, text, text\) to service_role/);
});

test("email/SMS reservation refuses churches awaiting payment or lapsed", () => {
  const fn = sql.slice(sql.indexOf("function public.reserve_communication_credits"));
  assert.match(fn, /subscription_usable/);
  assert.match(fn, /subscription inactive/);
});

test("top-ups only extend an allowance the plan includes", () => {
  assert.match(init, /product\.product_type === "addon"/);
  assert.match(init, /ai_addons/);
  assert.match(init, /not part of your plan/);
});

// O6 storage limit (20261128130000).
const quotaFile = fs.readdirSync("supabase/migrations").find((f) => f.includes("storage_quota_enforcement"));
const quota = quotaFile ? fs.readFileSync(path.join("supabase/migrations", quotaFile), "utf8") : "";

test("storage limit is enforced by a RESTRICTIVE rule for paid churches only", () => {
  assert.ok(quota, "storage_quota_enforcement migration missing");
  assert.match(quota, /create policy storage_plan_quota_insert on storage\.objects\s+as restrictive\s+for insert\s+to anon, authenticated/);
  assert.match(quota, /v_activated is null/, "churches created before billing must stay unrestricted");
  assert.match(quota, /storage_addons_gb/);
  assert.match(quota, /set search_path = ''/);
  assert.doesNotMatch(quota, /create trigger/i, "no trigger on storage.objects");
});

// O2 direct messages (20261128140000): church-to-person emails are signed-in,
// tenant-checked and counted; no unauthenticated relay on Vestry's sender.
test("member welcome / booking confirmation: staff of the church only, counted, recipient from records", () => {
  for (const fn of ["send-member-welcome", "send-booking-confirmation"]) {
    const src = fs.readFileSync(`supabase/functions/${fn}/index.ts`, "utf8");
    assert.match(src, /authorizeTenantActor\(req, db, tenantId\)/, `${fn} must check the caller`);
    assert.match(src, /consumeMessageCredit\(db, tenantId, "email"\)/, `${fn} must count emails`);
    assert.match(src, /refundMessageCredit/, `${fn} must refund on provider failure`);
    assert.match(src, /escapeHtml/, `${fn} must escape text`);
    assert.ok(src.indexOf("consumeMessageCredit") < src.indexOf("api.resend.com"), `${fn}: count before sending`);
  }
  const booking = fs.readFileSync("supabase/functions/send-booking-confirmation/index.ts", "utf8");
  assert.doesNotMatch(booking, /payload\?*\.to\b|const \{[^}]*\bto\b/, "recipient must come from the booking, not the request");
  const welcome = fs.readFileSync("supabase/functions/send-member-welcome/index.ts", "utf8");
  assert.match(welcome, /\.eq\("id", memberId\)\.eq\("tenant_id", tenantId\)/);
});

test("Bible reminder no longer emails arbitrary addresses", () => {
  const src = fs.readFileSync("supabase/functions/send-bible-reminder/index.ts", "utf8");
  assert.doesNotMatch(src, /api\.resend\.com/);
  assert.match(src, /getAuthenticatedTenantActor/);
});

test("message credits are service-role only", () => {
  const f = fs.readdirSync("supabase/migrations").find((x) => x.includes("direct_message_allowance"));
  const s = fs.readFileSync(path.join("supabase/migrations", f), "utf8");
  assert.match(s, /revoke all on function public\.consume_message_credits\(text, text, integer\) from public, anon, authenticated/);
  assert.match(s, /grant execute on function public\.consume_message_credits\(text, text, integer\) to service_role/);
  assert.match(s, /email_not_in_plan/);
});
