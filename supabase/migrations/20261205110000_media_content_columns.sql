-- Media pages: columns the screens use but the tables never had (5 Dec 2026).
--
-- Finding 15: saving a sermon failed with HTTP 400 because the sermon form sends
--   `description` and public.sermons has no such column (PostgREST PGRST204).
-- Finding 13: albums. The Church Media page orders albums by `sort_order` and shows a
--   `description`; the member portal lists albums whose `visibility` is "members".
--   None of the three columns existed, so the album list failed for staff and members.

alter table public.sermons add column if not exists description text;

alter table public.media_albums add column if not exists description text;
alter table public.media_albums add column if not exists sort_order integer not null default 0;
alter table public.media_albums add column if not exists visibility text not null default 'members';
alter table public.media_albums add column if not exists updated_at timestamptz default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'media_albums_visibility_check') then
    alter table public.media_albums
      add constraint media_albums_visibility_check check (visibility in ('members', 'admin'));
  end if;
end $$;

-- Members see albums shared with members only (staff-only albums stay hidden).
drop policy if exists media_albums_member_read on public.media_albums;
create policy media_albums_member_read on public.media_albums for select to authenticated
  using (visibility = 'members' and private.member_has_tenant(tenant_id::varchar));

-- An item can only be placed in an album of its own church.
create or replace function private.church_media_item_album_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.album_id is not null and not exists (
    select 1 from public.media_albums a where a.id::text = new.album_id and a.tenant_id::text = new.tenant_id
  ) then
    raise exception 'That album belongs to another church.' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.church_media_item_album_check() from public, anon, authenticated;

drop trigger if exists church_media_items_album_check on public.church_media_items;
create trigger church_media_items_album_check
  before insert or update of album_id, tenant_id on public.church_media_items
  for each row execute function private.church_media_item_album_check();

-- Removing an album leaves its media in the library (existing foreign key: ON DELETE SET NULL).

notify pgrst, 'reload schema';
