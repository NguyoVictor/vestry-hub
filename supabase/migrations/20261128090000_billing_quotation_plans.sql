-- Church billing per the Vestry Hub quotation (27 Oct 2026), user decisions 28 Nov 2026:
--   * Plans Normal KSh 10,500 / Growth KSh 13,000 / Pro KSh 16,500 per month, VAT inclusive.
--     No free plan. Payment integrations (IntaSend or Daraja) on every plan.
--   * No member / staff / branch caps (stored as 1,000,000 = "unlimited"); storage 20 / 50 / 100 GB.
--   * Email allowance Growth 1,000 / Pro 3,000; AI requests Pro 300. SMS: church buys its own.
--   * One-time: onboarding & setup KSh 10,000 (all plans), SMS sender-name registration KSh 9,280.
--   * Top-ups kept: 500 emails KSh 100, 20 AI requests KSh 300. Member / SMS / storage top-ups retired.
--   * NEW churches (created after this migration) start "pending_payment": they must pay the setup
--     fee + first month (M-Pesa via Vestry's IntaSend account) before using the app.
--   * EXISTING churches are left exactly as they are (no row is created or changed for them).
-- Payments are confirmed only by the server after the IntaSend status API says COMPLETE.

-- 1. Catalog: allow one-time fee products.
alter table public.subscription_catalog drop constraint if exists subscription_catalog_product_type_check;
alter table public.subscription_catalog add constraint subscription_catalog_product_type_check
  check (product_type in ('plan', 'addon', 'fee'));
alter table public.subscription_catalog drop constraint if exists subscription_catalog_check;
alter table public.subscription_catalog add constraint subscription_catalog_check
  check ((product_type = 'plan' and plan_key is not null and addon_key is null)
      or (product_type = 'addon' and addon_key is not null and plan_key is null)
      or (product_type = 'fee' and plan_key is null and addon_key is null));

-- Retire products that are no longer sold (kept for history; inactive rows are not readable by clients).
update public.subscription_catalog set active = false, updated_at = now()
 where product_code in ('plan_free', 'plan_basic', 'addon_members_100', 'addon_sms_100', 'addon_storage_5gb');

insert into public.subscription_catalog(product_code, product_type, plan_key, addon_key, name, amount_kes, billing_period, entitlements, sort_order, active)
values
('plan_normal', 'plan', 'normal', null, 'Normal', 10500, 'monthly',
 '{"member_limit":1000000,"staff_limit":1000000,"branch_limit":1000000,"storage_limit_gb":20,"sms_credits":0,"email_credits":0,"ai_credits":0,"mpesa_giving":true,"sermon_ai":false}'::jsonb, 10, true),
('plan_growth', 'plan', 'growth', null, 'Growth', 13000, 'monthly',
 '{"member_limit":1000000,"staff_limit":1000000,"branch_limit":1000000,"storage_limit_gb":50,"sms_credits":0,"email_credits":1000,"ai_credits":0,"mpesa_giving":true,"sermon_ai":false}'::jsonb, 20, true),
('plan_pro', 'plan', 'pro', null, 'Pro', 16500, 'monthly',
 '{"member_limit":1000000,"staff_limit":1000000,"branch_limit":1000000,"storage_limit_gb":100,"sms_credits":0,"email_credits":3000,"ai_credits":300,"mpesa_giving":true,"sermon_ai":true}'::jsonb, 30, true),
('fee_setup', 'fee', null, null, 'Onboarding and setup fee', 10000, 'one_time', '{"fee_key":"setup"}'::jsonb, 50, true),
('fee_sms_sender', 'fee', null, null, 'SMS sender-name registration', 9280, 'one_time', '{"fee_key":"sms_sender"}'::jsonb, 60, true),
('addon_email_500', 'addon', null, 'email_addons', 'Extra Emails', 100, 'one_time', '{"addon_key":"email_addons","amount":500}'::jsonb, 120, true),
('addon_ai_20', 'addon', null, 'ai_addons', 'Extra AI Requests', 300, 'one_time', '{"addon_key":"ai_addons","amount":20}'::jsonb, 130, true)
on conflict (product_code) do update set
  product_type = excluded.product_type, plan_key = excluded.plan_key, addon_key = excluded.addon_key,
  name = excluded.name, amount_kes = excluded.amount_kes, billing_period = excluded.billing_period,
  entitlements = excluded.entitlements, sort_order = excluded.sort_order, active = excluded.active, updated_at = now();

-- 2. Subscription state.
alter table public.tenant_subscriptions
  add column if not exists activated_at timestamptz,
  add column if not exists setup_fee_paid_at timestamptz,
  add column if not exists sms_sender_fee_paid_at timestamptz;

alter table public.subscription_payment_attempts
  add column if not exists includes_setup_fee boolean not null default false,
  add column if not exists provider text not null default 'daraja';

-- 3. New churches start awaiting payment (Normal entitlements until they choose a plan).
create or replace function private.create_pending_subscription()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ent jsonb;
begin
  select entitlements into v_ent from public.subscription_catalog where product_code = 'plan_normal';
  v_ent := coalesce(v_ent, '{}'::jsonb);
  insert into public.tenant_subscriptions(
    tenant_id, plan, status, member_limit, staff_limit, branch_limit, storage_limit_gb,
    sms_credits, email_credits, ai_credits, current_period_start, current_period_end)
  values (
    new.id::uuid, 'normal', 'pending_payment',
    coalesce((v_ent->>'member_limit')::integer, 1000000), coalesce((v_ent->>'staff_limit')::integer, 1000000),
    coalesce((v_ent->>'branch_limit')::integer, 1000000), coalesce((v_ent->>'storage_limit_gb')::numeric, 20),
    0, 0, 0, null, null)
  on conflict (tenant_id) do nothing;
  return new;
end;
$$;
revoke all on function private.create_pending_subscription() from public, anon, authenticated;

drop trigger if exists tenants_create_pending_subscription on public.tenants;
create trigger tenants_create_pending_subscription
  after insert on public.tenants
  for each row execute function private.create_pending_subscription();

-- 4. Apply a verified payment. Called only by the service role after the
--    provider's status API confirmed the payment (p_amount = expected amount).
create or replace function public.apply_subscription_payment_callback(
  p_checkout_request_id text,
  p_result_code integer,
  p_result_desc text,
  p_amount numeric default null,
  p_receipt text default null,
  p_phone text default null,
  p_raw_callback jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.subscription_payment_attempts%rowtype;
  v_product public.subscription_catalog%rowtype;
  v_sub public.tenant_subscriptions%rowtype;
  v_ent jsonb;
  v_addon_key text;
  v_addon_amount numeric;
  v_status text;
  v_start timestamptz;
  v_desc text;
begin
  select * into v_attempt from public.subscription_payment_attempts
   where checkout_request_id = p_checkout_request_id for update;
  if not found then
    return jsonb_build_object('applied', false, 'reason', 'unknown_checkout');
  end if;
  if v_attempt.status = 'success' then
    return jsonb_build_object('applied', false, 'reason', 'already_success', 'attempt_id', v_attempt.id);
  end if;

  if coalesce(p_result_code, -1) <> 0 then
    v_status := case p_result_code when 1032 then 'cancelled' when 1037 then 'timeout' else 'failed' end;
    update public.subscription_payment_attempts
       set status = v_status, result_code = p_result_code, result_desc = p_result_desc,
           raw_callback = coalesce(p_raw_callback, '{}'::jsonb), updated_at = now(), completed_at = now()
     where id = v_attempt.id and status <> 'success';
    return jsonb_build_object('applied', false, 'reason', v_status, 'attempt_id', v_attempt.id);
  end if;

  if p_amount is null or round(p_amount::numeric, 0)::integer <> v_attempt.expected_amount then
    update public.subscription_payment_attempts
       set status = 'failed', result_code = p_result_code, result_desc = 'amount_mismatch',
           raw_callback = coalesce(p_raw_callback, '{}'::jsonb), updated_at = now(), completed_at = now()
     where id = v_attempt.id;
    return jsonb_build_object('applied', false, 'reason', 'amount_mismatch', 'attempt_id', v_attempt.id);
  end if;

  -- The product may have been retired after the attempt was created: the price paid still counts.
  select * into v_product from public.subscription_catalog where product_code = v_attempt.product_code;
  if not found then
    raise exception 'catalog product not found';
  end if;
  v_ent := v_product.entitlements;

  select * into v_sub from public.tenant_subscriptions where tenant_id = v_attempt.tenant_id for update;
  if not found then
    -- Existing church (created before billing) paying for the first time: create its
    -- row as it is today (legacy, unrestricted); a plan payment below then activates it.
    insert into public.tenant_subscriptions(tenant_id, plan, status)
    values (v_attempt.tenant_id, 'free', 'active')
    returning * into v_sub;
  end if;

  if v_product.product_type = 'plan' then
    -- Renewing the same, still-running plan extends it; otherwise the new period starts now.
    v_start := case when v_sub.plan = v_product.plan_key and v_sub.status = 'active'
                         and v_sub.current_period_end is not null and v_sub.current_period_end > now()
                    then v_sub.current_period_end else now() end;
    update public.tenant_subscriptions
       set plan = v_product.plan_key,
           status = 'active',
           member_limit = coalesce((v_ent->>'member_limit')::integer, member_limit),
           staff_limit = coalesce((v_ent->>'staff_limit')::integer, staff_limit),
           branch_limit = coalesce((v_ent->>'branch_limit')::integer, branch_limit),
           storage_limit_gb = coalesce((v_ent->>'storage_limit_gb')::numeric, storage_limit_gb),
           sms_credits = coalesce((v_ent->>'sms_credits')::integer, sms_credits),
           email_credits = coalesce((v_ent->>'email_credits')::integer, email_credits),
           ai_credits = coalesce((v_ent->>'ai_credits')::integer, ai_credits),
           current_period_start = v_start,
           current_period_end = v_start + interval '1 month',
           activated_at = coalesce(activated_at, now()),
           setup_fee_paid_at = case when v_attempt.includes_setup_fee then coalesce(setup_fee_paid_at, now()) else setup_fee_paid_at end,
           pending_plan = null,
           downgrade_effective_at = null,
           updated_at = now()
     where tenant_id = v_attempt.tenant_id;
    v_desc := v_product.name || ' plan (1 month)' || case when v_attempt.includes_setup_fee then ' + onboarding and setup fee' else '' end;
  elsif v_product.product_type = 'fee' then
    case v_ent->>'fee_key'
      when 'setup' then update public.tenant_subscriptions set setup_fee_paid_at = coalesce(setup_fee_paid_at, now()), updated_at = now() where tenant_id = v_attempt.tenant_id;
      when 'sms_sender' then update public.tenant_subscriptions set sms_sender_fee_paid_at = coalesce(sms_sender_fee_paid_at, now()), updated_at = now() where tenant_id = v_attempt.tenant_id;
      else raise exception 'unsupported fee key';
    end case;
    v_desc := v_product.name;
  else
    v_addon_key := v_ent->>'addon_key';
    v_addon_amount := coalesce((v_ent->>'amount')::numeric, 0);
    case v_addon_key
      when 'member_addons' then update public.tenant_subscriptions set member_addons = member_addons + v_addon_amount::integer, updated_at = now() where tenant_id = v_attempt.tenant_id;
      when 'sms_addons' then update public.tenant_subscriptions set sms_addons = sms_addons + v_addon_amount::integer, updated_at = now() where tenant_id = v_attempt.tenant_id;
      when 'email_addons' then update public.tenant_subscriptions set email_addons = email_addons + v_addon_amount::integer, updated_at = now() where tenant_id = v_attempt.tenant_id;
      when 'ai_addons' then update public.tenant_subscriptions set ai_addons = ai_addons + v_addon_amount::integer, updated_at = now() where tenant_id = v_attempt.tenant_id;
      when 'storage_addons_gb' then update public.tenant_subscriptions set storage_addons_gb = storage_addons_gb + v_addon_amount, updated_at = now() where tenant_id = v_attempt.tenant_id;
      else raise exception 'unsupported addon key';
    end case;
    v_desc := v_product.name;
  end if;

  insert into public.billing_history(
    tenant_id, transaction_type, description, amount, currency, payment_method,
    payment_reference, payment_status, plan_purchased, addon_type, addon_quantity
  ) values (
    v_attempt.tenant_id::text,
    case v_product.product_type when 'addon' then 'addon'
         when 'plan' then case when v_sub.plan = v_product.plan_key or v_sub.status = 'pending_payment' then 'subscription' else 'upgrade' end
         else 'subscription' end,
    v_desc, v_attempt.expected_amount, 'KES', 'mpesa', p_receipt, 'completed',
    v_product.plan_key, v_product.addon_key,
    case when v_product.product_type = 'addon' then (v_ent->>'amount')::integer else null end
  );

  update public.subscription_payment_attempts
     set status = 'success', result_code = 0, result_desc = p_result_desc,
         mpesa_receipt = p_receipt, phone = coalesce(p_phone, phone),
         raw_callback = coalesce(p_raw_callback, '{}'::jsonb), updated_at = now(), completed_at = now()
   where id = v_attempt.id;

  return jsonb_build_object('applied', true, 'reason', 'success', 'attempt_id', v_attempt.id, 'product_code', v_attempt.product_code);
end;
$$;

revoke all on function public.apply_subscription_payment_callback(text, integer, text, numeric, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.apply_subscription_payment_callback(text, integer, text, numeric, text, text, jsonb) to service_role;
