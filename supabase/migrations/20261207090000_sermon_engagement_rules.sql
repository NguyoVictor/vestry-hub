-- Member sermon engagement rules (7 Dec 2026).
--
-- sermon_reactions had two rules open to everyone, signed-out visitors included:
--   "Anyone can view reactions"   USING (true)  -> every church's reactions were readable;
--   "Anyone can insert reactions" any existing member id -> anyone could react in another
--   member's name.
-- sermon_views had row security on and no rules, so recording a view always failed; and the
-- view counter trigger ran with the visitor's rights, who may not update sermons, so
-- view_count never moved.
--
-- After this migration:
--   reactions: read by members of that church and staff with Media read access;
--              added/removed only by the member themself, on a published sermon of their church.
--   views:     recorded for a published sermon only, by a visitor (no member id) or by the
--              member themself; read by staff with Media read access; counter increments.
-- Bookmarks and notes already allow only the member themself; unchanged.

-- A published sermon of that church (definer: visitors cannot read sermons themselves).
create or replace function private.sermon_is_published(p_sermon_id text, p_tenant_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.sermons s
    where s.id::text = p_sermon_id and s.tenant_id::text = p_tenant_id and s.is_published
  );
$$;

-- The signed-in member (portal session or linked account) is this member of this church.
-- Definer: portal sessions (anon role) may not call the member_* helpers directly; these
-- only look at the caller's own session token / auth.uid().
create or replace function private.is_own_member(p_member_id text, p_tenant_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_member_id is not null and (
    p_member_id = (private.member_session_member_id(p_tenant_id::varchar))::text
    or (private.member_has_member(p_member_id::varchar) and private.member_has_tenant(p_tenant_id::varchar))
  );
$$;

-- Any member of this church (session or linked account).
create or replace function private.is_church_member(p_tenant_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.member_session_member_id(p_tenant_id::varchar) is not null
      or private.member_has_tenant(p_tenant_id::varchar);
$$;

revoke all on function private.sermon_is_published(text, text) from public;
revoke all on function private.is_own_member(text, text) from public;
revoke all on function private.is_church_member(text) from public;
grant execute on function private.sermon_is_published(text, text) to anon, authenticated;
grant execute on function private.is_own_member(text, text) to anon, authenticated;
grant execute on function private.is_church_member(text) to anon, authenticated;

-- Reactions
drop policy if exists "Anyone can view reactions" on public.sermon_reactions;
drop policy if exists "Anyone can insert reactions" on public.sermon_reactions;
drop policy if exists sermon_reactions_p5_delete_own on public.sermon_reactions;
drop policy if exists sermon_reactions_member_read on public.sermon_reactions;
drop policy if exists sermon_reactions_read on public.sermon_reactions;
drop policy if exists sermon_reactions_own_insert on public.sermon_reactions;
drop policy if exists sermon_reactions_own_delete on public.sermon_reactions;

-- Portal sessions use the anon role; staff checks are only for signed-in accounts.
create policy sermon_reactions_member_read on public.sermon_reactions for select to anon
  using (private.is_church_member(tenant_id));
create policy sermon_reactions_read on public.sermon_reactions for select to authenticated
  using (private.is_church_member(tenant_id) or private.can_read_media(tenant_id));
create policy sermon_reactions_own_insert on public.sermon_reactions for insert to anon, authenticated
  with check (private.is_own_member(member_id, tenant_id) and private.sermon_is_published(sermon_id, tenant_id));
create policy sermon_reactions_own_delete on public.sermon_reactions for delete to anon, authenticated
  using (private.is_own_member(member_id, tenant_id));

revoke update on public.sermon_reactions from anon, authenticated;

-- Views
drop policy if exists sermon_views_record on public.sermon_views;
drop policy if exists sermon_views_staff_read on public.sermon_views;

create policy sermon_views_record on public.sermon_views for insert to anon, authenticated
  with check (
    private.sermon_is_published(sermon_id, tenant_id)
    and (member_id is null or private.is_own_member(member_id, tenant_id))
  );
create policy sermon_views_staff_read on public.sermon_views for select to authenticated
  using (private.can_read_media(tenant_id));

revoke update, delete on public.sermon_views from anon, authenticated;

-- The counter runs as owner so a member's (or visitor's) view is counted.
create or replace function public.increment_sermon_view_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.sermons set view_count = coalesce(view_count, 0) + 1 where id = new.sermon_id;
  return new;
end;
$$;

revoke all on function public.increment_sermon_view_count() from public, anon, authenticated;

notify pgrst, 'reload schema';
