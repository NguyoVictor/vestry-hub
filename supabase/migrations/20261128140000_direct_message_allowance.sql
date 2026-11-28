-- O2 Emails a church sends straight to one person (member welcome, booking
-- confirmation, Bible reading reminder) count against the plan's monthly email
-- allowance, like bulk email does through reserve_communication_credits.
-- Quotation: Normal has no automated email; Growth 1,000 and Pro 3,000 a month.
-- SMS sent the same way uses the church's SMS credits (none until O4 is decided),
-- so those SMS are refused for now instead of being paid by Vestry.
-- Service role only (edge functions call these after checking the caller).

create or replace function public.consume_message_credits(p_tenant_id text, p_channel text, p_count integer default 1)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub public.tenant_subscriptions%rowtype;
begin
  if p_channel not in ('email', 'sms') then
    raise exception 'unsupported channel';
  end if;
  if coalesce(p_count, 0) <= 0 then
    raise exception 'count must be positive';
  end if;

  select * into v_sub from public.tenant_subscriptions where tenant_id::text = p_tenant_id for update;
  if not found then
    raise exception '%_not_in_plan', p_channel using errcode = 'P0001';
  end if;
  if not private.subscription_usable(v_sub.status, v_sub.activated_at, v_sub.current_period_end) then
    raise exception 'subscription inactive' using errcode = 'P0001';
  end if;

  if p_channel = 'email' then
    if coalesce(v_sub.email_credits, 0) <= 0 then
      raise exception 'email_not_in_plan' using errcode = 'P0001';
    end if;
    if coalesce(v_sub.email_used, 0) + coalesce(v_sub.email_reserved, 0) + p_count
       > coalesce(v_sub.email_credits, 0) + coalesce(v_sub.email_addons, 0) then
      raise exception 'email credit limit reached' using errcode = 'P0001';
    end if;
    update public.tenant_subscriptions set email_used = coalesce(email_used, 0) + p_count, updated_at = now() where id = v_sub.id;
  else
    if coalesce(v_sub.sms_credits, 0) + coalesce(v_sub.sms_addons, 0) <= 0 then
      raise exception 'sms_not_in_plan' using errcode = 'P0001';
    end if;
    if coalesce(v_sub.sms_used, 0) + coalesce(v_sub.sms_reserved, 0) + p_count
       > coalesce(v_sub.sms_credits, 0) + coalesce(v_sub.sms_addons, 0) then
      raise exception 'sms credit limit reached' using errcode = 'P0001';
    end if;
    update public.tenant_subscriptions set sms_used = coalesce(sms_used, 0) + p_count, updated_at = now() where id = v_sub.id;
  end if;
end;
$$;

-- Gives credits back when the provider refused the message.
create or replace function public.refund_message_credits(p_tenant_id text, p_channel text, p_count integer default 1)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_channel = 'email' then
    update public.tenant_subscriptions set email_used = greatest(coalesce(email_used, 0) - greatest(p_count, 0), 0), updated_at = now() where tenant_id::text = p_tenant_id;
  elsif p_channel = 'sms' then
    update public.tenant_subscriptions set sms_used = greatest(coalesce(sms_used, 0) - greatest(p_count, 0), 0), updated_at = now() where tenant_id::text = p_tenant_id;
  end if;
end;
$$;

revoke all on function public.consume_message_credits(text, text, integer) from public, anon, authenticated;
revoke all on function public.refund_message_credits(text, text, integer) from public, anon, authenticated;
grant execute on function public.consume_message_credits(text, text, integer) to service_role;
grant execute on function public.refund_message_credits(text, text, integer) to service_role;
