// Church subscription payments (billing per the Vestry Hub quotation, 20261128090000).
// Money goes to VESTRY's own IntaSend account (VESTRY_INTASEND_SECRET_KEY), not the
// church's. verify_jwt = true. Only an active church admin (super_admin / church_admin)
// of the caller's own church can pay.
//   POST { action: "start", product_code, phone }
//     → creates a payment attempt and sends the M-Pesa prompt. A church that is
//       awaiting activation must buy a plan, and the onboarding & setup fee is added
//       automatically (decided here, never by the browser).
//   POST { action: "check", attempt_id }
//     → asks IntaSend for the invoice status; only a COMPLETE invoice for the right
//       reference and amount activates / renews / tops up (apply_subscription_payment_callback).
// The payer covers IntaSend's M-Pesa fee (CUSTOMER-PAYS): the quotation keeps mobile-money
// charges outside the subscription price.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { intasendPost, keyPairEnv, normalizeKenyanPhone, verifyStatusReply } from "../_shared/intasend.ts";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};
const reply = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), { status, headers });
const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const ADMIN_ROLES = ["super_admin", "church_admin"];

const subscriptionApiRef = (attemptId: string) => `sub_${attemptId}`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL"), serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return reply({ error: "server_configuration_error" }, 500);
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const bearer = /^Bearer\s+([^\s]+)$/i.exec(req.headers.get("Authorization")?.trim() ?? "");
  if (!bearer) return reply({ error: "unauthorized" }, 401);
  const { data: auth, error: authError } = await db.auth.getUser(bearer[1]);
  if (authError || !auth.user) return reply({ error: "unauthorized" }, 401);
  const { data: actor } = await db.from("users").select("id, tenant_id, role, status").eq("id", auth.user.id).maybeSingle();
  if (!actor?.tenant_id || actor.status !== "active" || !ADMIN_ROLES.includes(String(actor.role ?? "").toLowerCase())) {
    return reply({ error: "Only a church administrator can manage the subscription." }, 403);
  }
  const tenantId = String(actor.tenant_id);

  const secret = Deno.env.get("VESTRY_INTASEND_SECRET_KEY") ?? "";
  const publishable = Deno.env.get("VESTRY_INTASEND_PUBLISHABLE_KEY") ?? "";
  if (!keyPairEnv(secret, publishable).ok) return reply({ error: "Subscription payments are not configured yet. Please contact Vestry Hub." }, 503);

  const body = await req.json().catch(() => ({}));
  const action = clean(body?.action) || "start";

  if (action === "check") {
    const attemptId = clean(body?.attempt_id);
    const { data: attempt } = await db.from("subscription_payment_attempts")
      .select("id, tenant_id, status, expected_amount, checkout_request_id, provider")
      .eq("id", attemptId).eq("tenant_id", tenantId).maybeSingle();
    if (!attempt || attempt.provider !== "intasend" || !attempt.checkout_request_id) return reply({ error: "Payment not found." }, 404);
    if (attempt.status !== "pending") return reply({ ok: true, status: attempt.status });

    const st = await intasendPost("/payment/status/", secret, { invoice_id: attempt.checkout_request_id });
    const inv = ((st.json?.invoice ?? st.json ?? {}) as Record<string, unknown>);
    const state = String(inv.state ?? "").toUpperCase();
    if (state === "FAILED" || state === "CANCELED" || state === "CANCELLED") {
      await db.rpc("apply_subscription_payment_callback", {
        p_checkout_request_id: attempt.checkout_request_id, p_result_code: state === "FAILED" ? 1 : 1032,
        p_result_desc: String(inv.failed_reason ?? state).slice(0, 200), p_amount: null, p_receipt: null, p_phone: null, p_raw_callback: {},
      });
      return reply({ ok: true, status: state === "FAILED" ? "failed" : "cancelled", detail: String(inv.failed_reason ?? "") });
    }
    const verdict = verifyStatusReply(st.status, st.json, subscriptionApiRef(attempt.id), attempt.expected_amount);
    if (!verdict.ok) {
      if (state === "COMPLETE") console.error("subscription check: complete but not verified", verdict.reason);
      return reply({ ok: true, status: "pending" });
    }
    const { data: applied, error } = await db.rpc("apply_subscription_payment_callback", {
      p_checkout_request_id: attempt.checkout_request_id, p_result_code: 0, p_result_desc: "COMPLETE",
      p_amount: attempt.expected_amount, p_receipt: verdict.receipt, p_phone: null, p_raw_callback: {},
    });
    if (error) { console.error("subscription check: apply failed", error.code); return reply({ error: "Could not record the payment. Please contact Vestry Hub." }, 500); }
    return reply({ ok: true, status: "success", applied });
  }

  if (action !== "start") return reply({ error: "unknown action" }, 400);
  const productCode = clean(body?.product_code);
  const phone = normalizeKenyanPhone(body?.phone);
  if (!phone) return reply({ error: "Enter a valid Kenyan M-Pesa number, e.g. 0712 345 678." }, 400);

  const { data: product } = await db.from("subscription_catalog")
    .select("product_code, product_type, plan_key, addon_key, name, amount_kes, sort_order")
    .eq("product_code", productCode).eq("active", true).maybeSingle();
  if (!product || Number(product.amount_kes) <= 0) return reply({ error: "Unknown subscription product." }, 400);

  const { data: sub } = await db.from("tenant_subscriptions")
    .select("plan, status, activated_at, setup_fee_paid_at, current_period_end, email_credits, ai_credits")
    .eq("tenant_id", tenantId).maybeSingle();
  const awaiting = sub?.status === "pending_payment";
  if (awaiting && product.product_type !== "plan") return reply({ error: "Choose a plan to activate your church first." }, 409);
  // Top-ups only extend an allowance the plan includes (AI is Pro only; email Growth and Pro).
  if (product.product_type === "addon") {
    const included = product.addon_key === "ai_addons" ? Number(sub?.ai_credits ?? 0) : product.addon_key === "email_addons" ? Number(sub?.email_credits ?? 0) : 0;
    if (!(included > 0)) return reply({ error: "This top-up is not part of your plan. Upgrade your plan first." }, 409);
  }

  // A running paid plan can be downgraded only from the next billing date.
  if (product.product_type === "plan" && sub && !awaiting && sub.activated_at && sub.current_period_end && new Date(sub.current_period_end) > new Date()) {
    const { data: current } = await db.from("subscription_catalog").select("sort_order").eq("product_code", `plan_${sub.plan}`).maybeSingle();
    if (current && Number(product.sort_order) < Number(current.sort_order)) {
      await db.from("tenant_subscriptions").update({ pending_plan: product.plan_key, downgrade_effective_at: sub.current_period_end, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId);
      return reply({ ok: true, scheduled_downgrade: true, pending_plan: product.plan_key, effective_at: sub.current_period_end });
    }
  }

  const includeSetupFee = awaiting && !sub?.setup_fee_paid_at;
  let amount = Number(product.amount_kes);
  if (includeSetupFee) {
    const { data: fee } = await db.from("subscription_catalog").select("amount_kes").eq("product_code", "fee_setup").eq("active", true).maybeSingle();
    if (!fee) return reply({ error: "Setup fee is not configured." }, 500);
    amount += Number(fee.amount_kes);
  }

  const { data: attempt, error: attemptError } = await db.from("subscription_payment_attempts")
    .insert({ tenant_id: tenantId, product_code: product.product_code, expected_amount: amount, phone, status: "pending", includes_setup_fee: includeSetupFee, provider: "intasend" })
    .select("id").single();
  if (attemptError || !attempt) return reply({ error: "Could not start the payment." }, 500);

  const stk = await intasendPost("/payment/mpesa-stk-push/", secret, {
    amount, phone_number: phone, api_ref: subscriptionApiRef(attempt.id), mobile_tarrif: "CUSTOMER-PAYS",
  });
  const invoice = (stk.json?.invoice ?? null) as Record<string, unknown> | null;
  const invoiceId = invoice && typeof invoice.invoice_id === "string" ? invoice.invoice_id : null;
  if (stk.status >= 300 || !invoiceId) {
    await db.from("subscription_payment_attempts").update({ status: "failed", result_desc: `intasend_rejected_${stk.status}`, completed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", attempt.id);
    return reply({ error: "M-Pesa could not send the payment prompt. Check the number and try again." }, 502);
  }
  await db.from("subscription_payment_attempts").update({ checkout_request_id: invoiceId, updated_at: new Date().toISOString() }).eq("id", attempt.id);

  return reply({
    ok: true, attempt_id: attempt.id, amount_kes: amount, includes_setup_fee: includeSetupFee, product_code: product.product_code,
    customer_message: "Check your phone and enter your M-Pesa PIN.",
  }, 202);
});
