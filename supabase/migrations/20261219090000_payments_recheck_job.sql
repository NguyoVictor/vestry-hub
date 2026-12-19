-- 19 Dec 2026: scheduled recheck of M-Pesa payments that IntaSend reported
-- COMPLETE but whose immediate status-API verification failed (HTTP 403 on
-- both live payments so far). Runs the payments-recheck Edge Function every
-- minute through the same project-local caller and Vault worker token as the
-- email and SMS queues. The function only confirms after full verification.
-- Rollback: restore the allow-list without 'payments-recheck' (as in
-- 20261212130000) and cron.unschedule('payments-recheck').

create or replace function private.invoke_queue_worker(p_function text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_token text;
begin
  if p_function not in ('process-email-queue', 'process-email-automations', 'process-sms-queue', 'payments-recheck') then
    raise exception 'unknown queue worker %', p_function;
  end if;
  select decrypted_secret into v_base from vault.decrypted_secrets where name = 'vestry_functions_base_url' limit 1;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'vestry_queue_worker_token' limit 1;
  if v_base is null or v_base !~ '^https://[a-z0-9]{20}\.supabase\.co$' or v_token is null then
    return;
  end if;
  perform net.http_post(
    url := v_base || '/functions/v1/' || p_function,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-vestry-worker-token', v_token),
    body := '{}'::jsonb
  );
end;
$$;
revoke all on function private.invoke_queue_worker(text) from public, anon, authenticated;

do $$
begin
  perform cron.unschedule('payments-recheck') where exists (select 1 from cron.job where jobname = 'payments-recheck');
  perform cron.schedule('payments-recheck', '* * * * *', $cron$ select private.invoke_queue_worker('payments-recheck'); $cron$);
end;
$$;
