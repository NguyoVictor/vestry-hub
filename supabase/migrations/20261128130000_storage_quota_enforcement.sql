-- O6 Storage limit enforced by the database (docs/recovery/PRO_PLAN_OBJECTIVES.md).
-- Plans: Normal 20 GB, Growth 50 GB, Pro 100 GB (+ any storage top-up). Uploads go
-- straight from the browser to Storage, so a check in the app alone can be skipped.
--
-- A RESTRICTIVE insert rule on storage.objects: on top of each bucket's own rule, a
-- NEW file under "<church id>/..." is refused once that church's files already reach
-- its limit. The size of the file being uploaded is not known when the rule runs,
-- so the last upload may go a little over; the next one is refused. Upload screens
-- also check the file size in the browser beforehand (T12).
--
-- Only paid churches (activated_at set) are limited. Churches created before billing
-- keep their current behaviour (user decision 28 Nov: existing churches unchanged).
-- The service role (edge functions) bypasses RLS and is not affected.
-- Rollback: drop policy storage_plan_quota_insert on storage.objects.

create or replace function private.storage_upload_allowed(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant text := split_part(coalesce(p_name, ''), '/', 1);
  v_activated timestamptz;
  v_limit_gb numeric;
  v_bytes bigint;
begin
  if v_tenant = '' then
    return true;
  end if;
  select s.activated_at, s.storage_limit_gb + coalesce(s.storage_addons_gb, 0)
    into v_activated, v_limit_gb
    from public.tenant_subscriptions s
   where s.tenant_id::text = v_tenant;
  if not found or v_activated is null or v_limit_gb is null then
    return true;
  end if;
  -- LIKE on the tenant prefix can use the storage name index; church ids are uuids (no wildcards).
  select coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0)
    into v_bytes
    from storage.objects o
   where o.name like v_tenant || '/%';
  return v_bytes < (v_limit_gb * 1073741824)::bigint;
end;
$$;

revoke all on function private.storage_upload_allowed(text) from public;
grant execute on function private.storage_upload_allowed(text) to anon, authenticated;

drop policy if exists storage_plan_quota_insert on storage.objects;
create policy storage_plan_quota_insert on storage.objects
  as restrictive
  for insert
  to anon, authenticated
  with check (private.storage_upload_allowed(name));
