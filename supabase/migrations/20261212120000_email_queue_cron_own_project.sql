-- 12 Dec 2026: the queue crons (20260930113323) called a hard-coded project address
-- (crjdsxxkspvdwknrmijs), so on any other project they would call that project's
-- functions. Now the cron calls the address stored in this project's Vault under
-- 'vestry_functions_base_url' (set once per environment: https://<ref>.supabase.co).
-- The daily email automations job (08:00 Nairobi) uses the same worker token, so no
-- service key is kept in Vault for it. With no address stored, the jobs do nothing. The SMS queue stays unscheduled
-- until SMS (Sozuri) is rebuilt.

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
  if p_function not in ('process-email-queue', 'process-email-automations') then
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
  perform cron.unschedule('process-email-queue') where exists (select 1 from cron.job where jobname = 'process-email-queue');
  perform cron.unschedule('process-sms-queue') where exists (select 1 from cron.job where jobname = 'process-sms-queue');
  perform cron.schedule('process-email-queue', '* * * * *', $cron$ select private.invoke_queue_worker('process-email-queue'); $cron$);
  perform cron.unschedule('process-email-automations') where exists (select 1 from cron.job where jobname = 'process-email-automations');
  perform cron.schedule('process-email-automations', '0 5 * * *', $cron$ select private.invoke_queue_worker('process-email-automations'); $cron$);
end $$;
