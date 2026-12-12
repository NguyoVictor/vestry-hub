-- 12 Dec 2026: SMS through Sozuri, one Sozuri account per church (user decision 12 Dec;
-- each church registers and pays for its own sender name, D7). Replaces Africa's Talking.
--   * The church's Sozuri API key and delivery-report signing secret live in Vault; only
--     server functions (service role) can read them. The browser sees a status only.
--   * The old plain-text Africa's Talking key columns are dropped (sms_settings.at_api_key,
--     tenants.at_api_key and friends); any keys in them were readable by staff.
--   * sms_settings can no longer be written from the browser: sms-connect does it.
--   * Vestry does not meter SMS (the church's own Sozuri balance is the limit); jobs are
--     queued with 0 credits, which still needs an active Vestry plan.

alter table public.sms_settings
  add column if not exists sozuri_project text,
  add column if not exists sozuri_key_secret_id uuid,
  add column if not exists sozuri_signing_secret_id uuid,
  add column if not exists message_type text not null default 'transactional',
  add column if not exists connected_at timestamptz,
  add column if not exists connected_by text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sms_settings_message_type_check') then
    alter table public.sms_settings add constraint sms_settings_message_type_check
      check (message_type in ('transactional', 'promotional'));
  end if;
end $$;

alter table public.sms_settings drop column if exists at_username, drop column if exists at_api_key;
alter table public.tenants
  drop column if exists at_username, drop column if exists at_api_key, drop column if exists at_sms_enabled,
  drop column if exists at_low_balance_alert, drop column if exists at_low_balance_threshold;

-- Writes only through sms-connect (service role). Staff of the church may still read
-- the row (project, sender name, message type, connected flag: no secrets).
drop policy if exists "Users can manage their tenant's SMS settings" on public.sms_settings;
revoke insert, update, delete on public.sms_settings from anon, authenticated;

create or replace function public.sms_store_credentials(
  p_tenant_id text, p_project text, p_api_key text, p_sender_id text, p_message_type text,
  p_signing_secret text, p_actor text)
returns void language plpgsql security definer set search_path = '' as $fn$
declare v_key uuid; v_sig uuid;
begin
  if coalesce(p_api_key, '') = '' or coalesce(p_project, '') = '' or coalesce(p_sender_id, '') = ''
     or p_message_type not in ('transactional', 'promotional') then
    raise exception 'Invalid Sozuri settings.' using errcode = '22023';
  end if;
  insert into public.sms_settings(tenant_id) values (p_tenant_id) on conflict (tenant_id) do nothing;
  select sozuri_key_secret_id, sozuri_signing_secret_id into v_key, v_sig
    from public.sms_settings where tenant_id = p_tenant_id for update;

  if v_key is not null and exists (select 1 from vault.secrets where id = v_key) then
    perform vault.update_secret(v_key, p_api_key);
  else
    v_key := vault.create_secret(p_api_key, 'sozuri_key_' || p_tenant_id || '_' || replace(gen_random_uuid()::text, '-', ''),
                                 'Sozuri API key for church ' || p_tenant_id);
  end if;

  -- The signing secret is optional; an empty value keeps the one already stored.
  if coalesce(p_signing_secret, '') <> '' then
    if v_sig is not null and exists (select 1 from vault.secrets where id = v_sig) then
      perform vault.update_secret(v_sig, p_signing_secret);
    else
      v_sig := vault.create_secret(p_signing_secret, 'sozuri_signing_' || p_tenant_id || '_' || replace(gen_random_uuid()::text, '-', ''),
                                   'Sozuri delivery-report signing secret for church ' || p_tenant_id);
    end if;
  end if;

  update public.sms_settings
     set sozuri_project = p_project, sozuri_key_secret_id = v_key, sozuri_signing_secret_id = v_sig,
         sender_id = p_sender_id, message_type = p_message_type, is_configured = true,
         connected_at = now(), connected_by = p_actor, updated_at = now()
   where tenant_id = p_tenant_id;
end $fn$;

create or replace function public.sms_clear_credentials(p_tenant_id text)
returns void language plpgsql security definer set search_path = '' as $fn$
declare v_key uuid; v_sig uuid;
begin
  select sozuri_key_secret_id, sozuri_signing_secret_id into v_key, v_sig from public.sms_settings where tenant_id = p_tenant_id;
  if v_key is not null then delete from vault.secrets where id = v_key; end if;
  if v_sig is not null then delete from vault.secrets where id = v_sig; end if;
  update public.sms_settings
     set sozuri_project = null, sozuri_key_secret_id = null, sozuri_signing_secret_id = null,
         is_configured = false, connected_at = null, connected_by = null, updated_at = now()
   where tenant_id = p_tenant_id;
end $fn$;

-- For server functions only: everything needed to send for one church.
create or replace function public.sms_credentials_for_tenant(p_tenant_id text)
returns jsonb language sql stable security definer set search_path = '' as $fn$
  select jsonb_build_object('project', s.sozuri_project, 'api_key', k.decrypted_secret,
                            'sender_id', s.sender_id, 'message_type', s.message_type)
    from public.sms_settings s
    join vault.decrypted_secrets k on k.id = s.sozuri_key_secret_id
   where s.tenant_id = p_tenant_id and s.is_configured;
$fn$;

create or replace function public.sms_signing_secret_for_tenant(p_tenant_id text)
returns text language sql stable security definer set search_path = '' as $fn$
  select k.decrypted_secret
    from public.sms_settings s
    join vault.decrypted_secrets k on k.id = s.sozuri_signing_secret_id
   where s.tenant_id = p_tenant_id;
$fn$;

revoke all on function public.sms_store_credentials(text, text, text, text, text, text, text),
  public.sms_clear_credentials(text), public.sms_credentials_for_tenant(text),
  public.sms_signing_secret_for_tenant(text) from public, anon, authenticated;
grant execute on function public.sms_store_credentials(text, text, text, text, text, text, text),
  public.sms_clear_credentials(text), public.sms_credentials_for_tenant(text),
  public.sms_signing_secret_for_tenant(text) to service_role;

-- Status for the app (no secrets): staff of the church, or the platform admin.
create or replace function public.sms_connection_status(p_tenant_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare s public.sms_settings;
begin
  if (p_tenant_id is not null
      and (private.is_platform_super_admin() or p_tenant_id = (private.get_staff_tenant_id())::text)) is not true then
    raise exception 'Only staff of this church can view its SMS settings.' using errcode = '42501';
  end if;
  select * into s from public.sms_settings where tenant_id = p_tenant_id;
  return jsonb_build_object(
    'connected', coalesce(s.is_configured, false) and s.sozuri_key_secret_id is not null,
    'project', s.sozuri_project,
    'sender_id', s.sender_id,
    'message_type', coalesce(s.message_type, 'transactional'),
    'delivery_reports', s.sozuri_signing_secret_id is not null,
    'connected_at', s.connected_at);
end $fn$;
revoke all on function public.sms_connection_status(text) from public, anon;
grant execute on function public.sms_connection_status(text) to authenticated;

-- Delivery reports are matched by Sozuri's message id.
create index if not exists sms_recipients_provider_message_idx on public.sms_recipients (at_message_id) where at_message_id is not null;

-- The SMS queue runs every minute, through the same project-local caller as email.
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
  if p_function not in ('process-email-queue', 'process-email-automations', 'process-sms-queue') then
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
  perform cron.unschedule('process-sms-queue') where exists (select 1 from cron.job where jobname = 'process-sms-queue');
  perform cron.schedule('process-sms-queue', '* * * * *', $cron$ select private.invoke_queue_worker('process-sms-queue'); $cron$);
end $$;
