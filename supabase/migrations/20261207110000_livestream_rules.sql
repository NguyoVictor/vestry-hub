-- Livestreaming (Finding 16), 7 Dec 2026.
--
-- Found on staging (all livestream tables empty):
--   * staff rules were "any users row in the church": no Media permission check, so
--     read-only staff could change streams;
--   * member rules compared members.id / member_id with auth.uid(), which never match
--     (portal members are identified by their portal session), so members saw nothing
--     and could not send prayer requests or set reminders;
--   * `livestreams` (legacy, unused screen) stores a stream key and allowed any user of
--     the church to read it;
--   * no stream status (upcoming / live / completed / cancelled), no publish switch,
--     no chat, no viewer data.
--
-- After this migration:
--   * providers, streams, recordings: staff with Media read access read; Media write
--     access writes; church members read providers and PUBLISHED, not-cancelled streams;
--   * stream status with a trigger that keeps is_live / started_at / ended_at in step;
--   * chat: members of the church post on a published, live stream with chat on, under
--     their own name (set by the server); staff with Media write access can hide;
--   * portal viewers: a heartbeat records which members watched (real data; providers'
--     own viewer counts are not available with embedding);
--   * prayer during a stream goes into the existing Requests workflow (member_requests,
--     type "Prayer Request"), linked to the stream, so it stays after the stream ends.

-- ── Helpers ──────────────────────────────────────────────────────────────────
-- The signed-in member of this church (portal session or linked account), or null.
create or replace function private.current_member_id(p_tenant_id text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (private.member_session_member_id(p_tenant_id::varchar))::text,
    (select mam.member_id::text from public.member_auth_memberships mam
      where mam.auth_user_id = (select auth.uid()) and mam.tenant_id::text = p_tenant_id
      limit 1)
  );
$$;
revoke all on function private.current_member_id(text) from public;
grant execute on function private.current_member_id(text) to anon, authenticated;

-- ── Providers ────────────────────────────────────────────────────────────────
alter table public.livestream_configs add column if not exists is_default boolean not null default false;
alter table public.livestream_configs alter column embed_url drop not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'livestream_configs_platform_check') then
    alter table public.livestream_configs add constraint livestream_configs_platform_check
      check (platform_type in ('youtube', 'facebook', 'jitsi', 'custom'));
  end if;
end $$;

-- ── Streams ──────────────────────────────────────────────────────────────────
alter table public.livestream_schedules add column if not exists status text not null default 'scheduled';
alter table public.livestream_schedules add column if not exists is_published boolean not null default false;
alter table public.livestream_schedules add column if not exists config_id text references public.livestream_configs(id) on delete set null;
alter table public.livestream_schedules add column if not exists started_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'livestream_schedules_status_check') then
    alter table public.livestream_schedules add constraint livestream_schedules_status_check
      check (status in ('scheduled', 'live', 'completed', 'cancelled'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'livestream_schedules_provider_check') then
    alter table public.livestream_schedules add constraint livestream_schedules_provider_check
      check (stream_provider is null or stream_provider in ('youtube', 'facebook', 'jitsi', 'custom'));
  end if;
end $$;
update public.livestream_schedules set status = 'live' where is_live and status = 'scheduled';

create or replace function private.livestream_schedule_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.config_id is not null and not exists (
    select 1 from public.livestream_configs c where c.id = new.config_id and c.tenant_id = new.tenant_id
  ) then
    raise exception 'That provider belongs to another church.' using errcode = '23514';
  end if;
  new.is_live := (new.status = 'live');
  if new.status = 'live' and (tg_op = 'INSERT' or old.status is distinct from 'live') then
    new.started_at := coalesce(new.started_at, now());
    new.ended_at := null;
  end if;
  if new.status = 'completed' and (tg_op = 'INSERT' or old.status is distinct from 'completed') then
    new.ended_at := coalesce(new.ended_at, now());
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.livestream_schedule_sync() from public, anon, authenticated;
drop trigger if exists livestream_schedules_sync on public.livestream_schedules;
create trigger livestream_schedules_sync before insert or update on public.livestream_schedules
  for each row execute function private.livestream_schedule_sync();

-- ── Chat ─────────────────────────────────────────────────────────────────────
create table if not exists public.livestream_chat_messages (
  id text primary key default (gen_random_uuid())::text,
  tenant_id text not null references public.tenants(id) on delete cascade,
  schedule_id text not null references public.livestream_schedules(id) on delete cascade,
  member_id text,
  author_user_id uuid,
  author_name text not null default '',
  body text not null check (char_length(btrim(body)) between 1 and 500),
  is_hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists livestream_chat_schedule_idx on public.livestream_chat_messages (schedule_id, created_at);
alter table public.livestream_chat_messages enable row level security;

-- The server sets who wrote the message; members cannot post under another name.
create or replace function private.livestream_chat_author()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_member text;
begin
  if not exists (select 1 from public.livestream_schedules s where s.id = new.schedule_id and s.tenant_id = new.tenant_id) then
    raise exception 'That stream belongs to another church.' using errcode = '23514';
  end if;
  -- Staff with Media write access post as the church team; everyone else as the member.
  if (select auth.uid()) is not null and private.can_write_media(new.tenant_id) then
    new.member_id := null;
    new.author_user_id := (select auth.uid());
    new.author_name := coalesce((select nullif(btrim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), '')
                                   from public.users u where u.id::text = (select auth.uid())::text), 'Church team');
  else
    v_member := private.current_member_id(new.tenant_id);
    if v_member is null then raise exception 'Members only.' using errcode = '42501'; end if;
    new.member_id := v_member;
    new.author_user_id := null;
    new.author_name := coalesce((select nullif(btrim(coalesce(m.first_name, '') || ' ' || coalesce(m.last_name, '')), '')
                                   from public.members m where m.id::text = v_member), 'Member');
  end if;
  new.is_hidden := false;
  new.created_at := now();
  return new;
end;
$$;
revoke all on function private.livestream_chat_author() from public, anon, authenticated;
drop trigger if exists livestream_chat_author on public.livestream_chat_messages;
create trigger livestream_chat_author before insert on public.livestream_chat_messages
  for each row execute function private.livestream_chat_author();

-- A published, live stream of that church with chat switched on.
create or replace function private.livestream_chat_open(p_schedule_id text, p_tenant_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.livestream_schedules s
    where s.id = p_schedule_id and s.tenant_id = p_tenant_id
      and s.is_published and s.status = 'live' and coalesce(s.chat_enabled, true));
$$;
create or replace function private.livestream_published(p_schedule_id text, p_tenant_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.livestream_schedules s
    where s.id = p_schedule_id and s.tenant_id = p_tenant_id and s.is_published and s.status <> 'cancelled');
$$;
revoke all on function private.livestream_chat_open(text, text) from public;
revoke all on function private.livestream_published(text, text) from public;
grant execute on function private.livestream_chat_open(text, text) to anon, authenticated;
grant execute on function private.livestream_published(text, text) to anon, authenticated;

-- ── Portal viewers ───────────────────────────────────────────────────────────
create table if not exists public.livestream_viewers (
  tenant_id text not null references public.tenants(id) on delete cascade,
  schedule_id text not null references public.livestream_schedules(id) on delete cascade,
  member_id text not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (schedule_id, member_id)
);
alter table public.livestream_viewers enable row level security;

-- Called by the member's watch screen every minute while a stream is live.
-- Returns the number of members watching now (seen in the last 2 minutes).
create or replace function public.livestream_heartbeat(p_schedule_id text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare v_tenant text; v_member text;
begin
  select s.tenant_id into v_tenant from public.livestream_schedules s
   where s.id = p_schedule_id and s.is_published and s.status = 'live';
  if v_tenant is null then return 0; end if;
  v_member := private.current_member_id(v_tenant);
  if v_member is null then raise exception 'Members only.' using errcode = '42501'; end if;
  insert into public.livestream_viewers (tenant_id, schedule_id, member_id)
  values (v_tenant, p_schedule_id, v_member)
  on conflict (schedule_id, member_id) do update set last_seen = now();
  return (select count(*) from public.livestream_viewers v
           where v.schedule_id = p_schedule_id and v.last_seen > now() - interval '2 minutes');
end;
$$;
revoke all on function public.livestream_heartbeat(text) from public;
grant execute on function public.livestream_heartbeat(text) to anon, authenticated;

-- ── Prayer during a stream → the existing Requests workflow ──────────────────
alter table public.member_requests add column if not exists livestream_id text
  references public.livestream_schedules(id) on delete set null;

create or replace function public.livestream_submit_prayer(p_schedule_id text, p_text text, p_private boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_s record; v_member text; v_type text; v_id text; v_text text := btrim(coalesce(p_text, ''));
begin
  select s.id, s.tenant_id, s.title into v_s from public.livestream_schedules s
   where s.id = p_schedule_id and s.is_published and s.status <> 'cancelled';
  if v_s.id is null then raise exception 'Stream not found.' using errcode = 'P0002'; end if;
  v_member := private.current_member_id(v_s.tenant_id);
  if v_member is null then raise exception 'Members only.' using errcode = '42501'; end if;
  if char_length(v_text) < 3 or char_length(v_text) > 2000 then
    raise exception 'Prayer request must be 3 to 2000 characters.' using errcode = '22023';
  end if;
  if (select count(*) from public.member_requests r
       where r.member_id = v_member and r.livestream_id = p_schedule_id and r.created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'Please wait a few minutes before sending another prayer request.' using errcode = 'P0001';
  end if;
  select t.internal_name into v_type from public.service_request_types t
   where t.tenant_id = v_s.tenant_id and coalesce(t.is_active, true) and t.internal_name in ('prayer_request', 'prayer')
   order by (t.internal_name = 'prayer_request') desc limit 1;
  insert into public.member_requests (tenant_id, member_id, request_type, title, description, priority, is_confidential, status, livestream_id)
  values (v_s.tenant_id, v_member, coalesce(v_type, 'prayer_request'), left('Prayer during: ' || v_s.title, 200),
          v_text, 'medium', coalesce(p_private, false), 'open', p_schedule_id)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.livestream_submit_prayer(text, text, boolean) from public;
grant execute on function public.livestream_submit_prayer(text, text, boolean) to anon, authenticated;

-- ── Row rules ────────────────────────────────────────────────────────────────
do $$
declare r record;
begin
  for r in select schemaname, tablename, policyname from pg_policies where schemaname = 'public'
    and tablename in ('livestream_configs', 'livestream_schedules', 'livestream_history', 'livestream_prayer_requests',
                      'livestream_reminders', 'livestreams', 'livestream_chat_messages', 'livestream_viewers')
  loop
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

-- Staff (Media permission) on every livestream table with a tenant_id.
do $$
declare t text;
begin
  foreach t in array array['livestream_configs', 'livestream_schedules', 'livestream_history', 'livestreams'] loop
    execute format('create policy %I on public.%I for select to authenticated using (private.can_read_media(tenant_id::text))', t || '_staff_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.can_write_media(tenant_id::text))', t || '_staff_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text))', t || '_staff_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.can_write_media(tenant_id::text))', t || '_staff_delete', t);
  end loop;
end $$;

-- Members: providers, published streams, recordings of their church.
create policy livestream_configs_member_read on public.livestream_configs for select to anon, authenticated
  using (private.current_member_id(tenant_id) is not null);
create policy livestream_schedules_member_read on public.livestream_schedules for select to anon, authenticated
  using (is_published and status <> 'cancelled' and private.current_member_id(tenant_id) is not null);
create policy livestream_history_member_read on public.livestream_history for select to anon, authenticated
  using (private.current_member_id(tenant_id) is not null);

-- Chat
create policy livestream_chat_member_read on public.livestream_chat_messages for select to anon, authenticated
  using (not is_hidden and private.livestream_published(schedule_id, tenant_id) and private.current_member_id(tenant_id) is not null);
create policy livestream_chat_staff_read on public.livestream_chat_messages for select to authenticated
  using (private.can_read_media(tenant_id));
create policy livestream_chat_member_insert on public.livestream_chat_messages for insert to anon, authenticated
  with check (private.current_member_id(tenant_id) is not null and private.livestream_chat_open(schedule_id, tenant_id));
create policy livestream_chat_staff_insert on public.livestream_chat_messages for insert to authenticated
  with check (private.can_write_media(tenant_id) and private.livestream_chat_open(schedule_id, tenant_id));
create policy livestream_chat_staff_moderate on public.livestream_chat_messages for update to authenticated
  using (private.can_write_media(tenant_id)) with check (private.can_write_media(tenant_id));
create policy livestream_chat_staff_delete on public.livestream_chat_messages for delete to authenticated
  using (private.can_write_media(tenant_id));
revoke update on public.livestream_chat_messages from anon;
grant select, insert on public.livestream_chat_messages to anon, authenticated;
grant update, delete on public.livestream_chat_messages to authenticated;

-- Viewers: written only by livestream_heartbeat; staff read.
create policy livestream_viewers_staff_read on public.livestream_viewers for select to authenticated
  using (private.can_read_media(tenant_id));
revoke insert, update, delete on public.livestream_viewers from anon, authenticated;
grant select on public.livestream_viewers to authenticated;

-- Old livestream prayer table: replaced by member_requests; staff may read what exists.
create policy livestream_prayer_requests_staff_read on public.livestream_prayer_requests for select to authenticated
  using (private.can_read_media(tenant_id));
revoke insert, update, delete on public.livestream_prayer_requests from anon, authenticated;

-- Reminders: the member's own only (nothing sends them until push is set up; the
-- portal does not offer them yet).
create policy livestream_reminders_own on public.livestream_reminders for all to anon, authenticated
  using (member_id = private.current_member_id(tenant_id))
  with check (member_id = private.current_member_id(tenant_id) and private.livestream_published(schedule_id, tenant_id));

-- The legacy `livestreams` table (with its stream key) now has staff rules only;
-- members and visitors have no rule on it, so they cannot read it.

notify pgrst, 'reload schema';
