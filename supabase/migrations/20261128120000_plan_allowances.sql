-- O1 Monthly plan allowances (docs/recovery/PRO_PLAN_OBJECTIVES.md).
-- Quotation: email 1,000 / 3,000 and AI 300 a month, unused allowance does not carry
-- over. Before this migration nothing reset usage safely: the old reset-monthly-credits
-- cron (scheduled on Production by 20260831174526) also moved every active paid period
-- forward a month WITHOUT a payment. That job is removed here; only a payment
-- (apply_subscription_payment_callback) may extend current_period_end.

alter table public.tenant_subscriptions
  add column if not exists usage_resets_at timestamptz;

-- 1. Remove the old jobs (no-op where they are not scheduled, e.g. staging).
do $$
declare j record;
begin
  if to_regclass('cron.job') is not null then
    for j in select jobid from cron.job
              where jobname in ('reset-monthly-credits', 'reset-email-quota', 'reset-plan-usage')
                 or command ilike '%reset-monthly-credits%' or command ilike '%reset-email-quota%'
    loop
      perform cron.unschedule(j.jobid);
    end loop;
  end if;
end $$;

-- 2. Same rule as src/lib/billingAccess.ts: awaiting payment, or more than 7 days
--    past a paid period, means no metered services. Churches created before billing
--    (no activated_at) keep working.
create or replace function private.subscription_usable(p_status text, p_activated_at timestamptz, p_period_end timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(p_status, '') not in ('pending_payment', 'cancelled')
     and (p_activated_at is null or p_period_end is null or p_period_end + interval '7 days' > now());
$$;
revoke all on function private.subscription_usable(text, timestamptz, timestamptz) from public, anon, authenticated;

-- 3. Next reset date: paid churches on their billing boundary, others on the 1st.
create or replace function private.tenant_subscriptions_usage_window()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and new.activated_at is not null
     and (old.activated_at is null or new.plan is distinct from old.plan) then
    -- First activation or a plan change: a fresh month of allowance from the new period.
    new.email_used := 0;
    new.ai_used := 0;
    new.sms_used := 0;
    new.usage_resets_at := coalesce(new.current_period_start, now()) + interval '1 month';
  elsif new.usage_resets_at is null then
    new.usage_resets_at := case
      when new.activated_at is not null then coalesce(new.current_period_start, now()) + interval '1 month'
      else date_trunc('month', now()) + interval '1 month'
    end;
  end if;
  return new;
end;
$$;
revoke all on function private.tenant_subscriptions_usage_window() from public, anon, authenticated;

drop trigger if exists tenant_subscriptions_usage_window on public.tenant_subscriptions;
create trigger tenant_subscriptions_usage_window
  before insert or update on public.tenant_subscriptions
  for each row execute function private.tenant_subscriptions_usage_window();

update public.tenant_subscriptions
   set usage_resets_at = case
         when activated_at is not null then coalesce(current_period_end, now())
         else date_trunc('month', now()) + interval '1 month'
       end
 where usage_resets_at is null;

-- 4. Reset due allowances. Top-ups are spent after the plan allowance; what is left of
--    a top-up carries over, the plan's unused allowance does not.
create or replace function private.reset_due_usage()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare v_count integer;
begin
  with due as (
    select id from public.tenant_subscriptions
     where usage_resets_at <= now()
     for update skip locked
  )
  update public.tenant_subscriptions s
     set email_addons = greatest(0, coalesce(s.email_addons, 0) - greatest(0, coalesce(s.email_used, 0) - coalesce(s.email_credits, 0))),
         ai_addons    = greatest(0, coalesce(s.ai_addons, 0)    - greatest(0, coalesce(s.ai_used, 0)    - coalesce(s.ai_credits, 0))),
         sms_addons   = greatest(0, coalesce(s.sms_addons, 0)   - greatest(0, coalesce(s.sms_used, 0)   - coalesce(s.sms_credits, 0))),
         email_used = 0,
         ai_used = 0,
         sms_used = 0,
         -- next boundary strictly after now (catches up if the job was paused)
         usage_resets_at = s.usage_resets_at + make_interval(months =>
           (extract(year from age(now(), s.usage_resets_at)) * 12
            + extract(month from age(now(), s.usage_resets_at)))::integer + 1),
         updated_at = now()
    from due
   where s.id = due.id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.reset_due_usage() from public, anon, authenticated;
grant execute on function private.reset_due_usage() to service_role;

do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.schedule('reset-plan-usage', '7 * * * *', 'select private.reset_due_usage()');
  end if;
end $$;

-- 5. AI credits (service role only; called by the AI edge functions).
drop function if exists public.reserve_ai_request(text, text, text);
drop function if exists public.release_ai_request(bigint);

create or replace function public.reserve_ai_request(p_tenant_id text, p_actor_id text, p_function_name text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub public.tenant_subscriptions%rowtype;
  v_recent integer;
  v_id bigint;
begin
  select count(*) into v_recent
    from private.ai_request_usage
   where tenant_id = p_tenant_id and actor_id = p_actor_id
     and requested_at > now() - interval '1 minute';
  if v_recent >= 10 then
    raise exception 'ai_rate_limit' using errcode = 'P0001';
  end if;

  select * into v_sub from public.tenant_subscriptions where tenant_id::text = p_tenant_id for update;
  -- AI is a Pro feature: a leftover top-up does not unlock it on another plan.
  if not found or coalesce(v_sub.ai_credits, 0) <= 0 then
    raise exception 'ai_not_in_plan' using errcode = 'P0001';
  end if;
  if not private.subscription_usable(v_sub.status, v_sub.activated_at, v_sub.current_period_end) then
    raise exception 'ai_plan_inactive' using errcode = 'P0001';
  end if;
  if coalesce(v_sub.ai_used, 0) >= coalesce(v_sub.ai_credits, 0) + coalesce(v_sub.ai_addons, 0) then
    raise exception 'ai_credit_limit' using errcode = 'P0001';
  end if;

  update public.tenant_subscriptions set ai_used = coalesce(ai_used, 0) + 1, updated_at = now() where id = v_sub.id;
  insert into private.ai_request_usage(tenant_id, actor_id, function_name)
  values (p_tenant_id, p_actor_id, left(coalesce(p_function_name, ''), 80))
  returning id into v_id;
  return v_id;
end;
$$;

-- Gives the credit back when the provider call failed. Idempotent.
create or replace function public.release_ai_request(p_request_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_tenant text;
begin
  update private.ai_request_usage set credit_reserved = false
   where id = p_request_id and credit_reserved
  returning tenant_id into v_tenant;
  if v_tenant is not null then
    update public.tenant_subscriptions
       set ai_used = greatest(coalesce(ai_used, 0) - 1, 0), updated_at = now()
     where tenant_id::text = v_tenant;
  end if;
end;
$$;

revoke all on function public.reserve_ai_request(text, text, text) from public, anon, authenticated;
revoke all on function public.release_ai_request(bigint) from public, anon, authenticated;
grant execute on function public.reserve_ai_request(text, text, text) to service_role;
grant execute on function public.release_ai_request(bigint) to service_role;

-- The old one-step helpers (no rate limit, no lapse check) are superseded.
drop function if exists public.reserve_ai_credit(text);
drop function if exists public.release_ai_credit(text);
drop function if exists private.reserve_ai_credit(text);
drop function if exists private.release_ai_credit(text);

-- 6. Email/SMS reservation: same body as 20260930110332 plus the billing check.
create or replace function public.reserve_communication_credits(p_tenant_id uuid, p_channel text, p_credits integer, p_payload jsonb, p_scheduled_at timestamp with time zone default null::timestamp with time zone)
returns uuid
language plpgsql
security definer
set search_path to 'public', 'pgmq', 'pg_temp'
as $function$
declare
  v_sub public.tenant_subscriptions%rowtype;
  v_limit integer;
  v_consumed integer;
  v_job_id uuid;
  v_queue text;
begin
  if p_channel not in ('email', 'sms') then
    raise exception 'unsupported communication channel';
  end if;
  if p_credits < 0 then
    raise exception 'credits cannot be negative';
  end if;

  select * into v_sub
  from public.tenant_subscriptions
  where tenant_id = p_tenant_id
  for update;

  if not found then
    raise exception 'subscription not found';
  end if;

  if not private.subscription_usable(v_sub.status, v_sub.activated_at, v_sub.current_period_end) then
    raise exception 'subscription inactive' using errcode = 'P0001';
  end if;

  if p_channel = 'email' then
    v_limit := coalesce(v_sub.email_credits, 0) + coalesce(v_sub.email_addons, 0);
    v_consumed := coalesce(v_sub.email_used, 0) + coalesce(v_sub.email_reserved, 0);
    if v_consumed + p_credits > v_limit then
      raise exception 'email credit limit reached' using errcode = 'P0001';
    end if;
    update public.tenant_subscriptions
      set email_reserved = email_reserved + p_credits, updated_at = now()
      where tenant_id = p_tenant_id;
    v_queue := 'outbound_email';
  else
    v_limit := coalesce(v_sub.sms_credits, 0) + coalesce(v_sub.sms_addons, 0);
    v_consumed := coalesce(v_sub.sms_used, 0) + coalesce(v_sub.sms_reserved, 0);
    if v_consumed + p_credits > v_limit then
      raise exception 'sms credit limit reached' using errcode = 'P0001';
    end if;
    update public.tenant_subscriptions
      set sms_reserved = sms_reserved + p_credits, updated_at = now()
      where tenant_id = p_tenant_id;
    v_queue := 'outbound_sms';
  end if;

  insert into public.communication_jobs(tenant_id, channel, payload, reserved_credits, scheduled_at)
  values (p_tenant_id, p_channel, coalesce(p_payload, '{}'::jsonb), p_credits, p_scheduled_at)
  returning id into v_job_id;

  perform pgmq.send(
    v_queue,
    jsonb_build_object('job_id', v_job_id),
    greatest(0, floor(extract(epoch from (coalesce(p_scheduled_at, now()) - now())))::integer)
  );

  return v_job_id;
end;
$function$;
