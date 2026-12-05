-- Separate "Media" permission area (user decision 5 Dec 2026) and media table rules.
--
-- 1. New permission area `media_management` (label "Media") for sermons, sermon
--    preparation and archives, the song library and set lists, church media and albums.
--    Until now these used "Communication tools". To keep every church's current setup,
--    custom roles and per-person overrides that set Communication tools get the same
--    level for Media.
-- 2. Media table rules. Most media tables had one rule, "any signed-in account whose
--    users row is in this church may do anything" (get_my_tenant_id), which also let staff
--    with read-only or no access change sermons, songs and albums, and gave members of
--    the portal no access to published sermons. Now:
--      write: staff with Media access (private.can_write_permission(..., 'media_management'));
--      read:  staff with Media read access; portal members of that church see published
--             sermons, sermon series, albums and photos, members/featured media items and
--             active media categories. Song library, set lists, media files/folders, studio
--             media and sermon archives are staff only.
--    Every existing rule on these tables is dropped first (names differ between projects).
-- 3. Media storage buckets use Media instead of Communication tools (20261205090000).
-- Livestream tables are handled with the livestream feature.

CREATE OR REPLACE FUNCTION private.custom_roles_validate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE k text; v text;
BEGIN
  IF jsonb_typeof(NEW.permissions) <> 'object' THEN
    RAISE EXCEPTION 'Role permissions must be an object.' USING ERRCODE = '22023';
  END IF;
  FOR k, v IN SELECT key, value #>> '{}' FROM jsonb_each(NEW.permissions) LOOP
    IF k NOT IN ('member_management','financial_records','event_management','communication_tools',
                 'reports_analytics','attendance','groups_ministries','church_settings','media_management') THEN
      RAISE EXCEPTION 'Unknown permission area: %', k USING ERRCODE = '22023';
    END IF;
    IF v NOT IN ('full_access','read_only','none') THEN
      RAISE EXCEPTION 'Level for % must be full_access, read_only or none.', k USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF lower(btrim(NEW.name)) IN ('super_admin','church_admin','member','guest','general_overseer','senior_pastor',
                                'pastor','assistant_pastor','accountant','leader','studio_operator','staff','volunteer',
                                'church admin','super admin') THEN
    RAISE EXCEPTION 'That name is reserved for a built-in role.' USING ERRCODE = '22023';
  END IF;
  NEW.name := btrim(NEW.name);
  NEW.updated_at := now();
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.my_permission_levels(p_tenant_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE u public.users; v_levels jsonb := '{}'::jsonb; k text; v_admin boolean;
BEGIN
  SELECT * INTO u FROM public.users WHERE id = (SELECT auth.uid())::text AND tenant_id = p_tenant_id AND status = 'active';
  IF u.id IS NULL THEN RETURN jsonb_build_object('is_admin', false, 'levels', '{}'::jsonb, 'roles', '[]'::jsonb); END IF;
  v_admin := lower(coalesce(u.role, '')) IN ('super_admin', 'church_admin') OR private.is_platform_super_admin();
  FOREACH k IN ARRAY ARRAY['member_management','financial_records','event_management','communication_tools',
                           'reports_analytics','attendance','groups_ministries','church_settings','media_management'] LOOP
    v_levels := v_levels || jsonb_build_object(k, CASE WHEN v_admin THEN 'full_access'
                                                       ELSE private.effective_permission_level(u.id, p_tenant_id, k) END);
  END LOOP;
  RETURN jsonb_build_object('is_admin', v_admin, 'levels', v_levels,
    'roles', coalesce((SELECT jsonb_agg(coalesce(a.role, r.name) ORDER BY coalesce(a.role, r.name))
                         FROM public.staff_role_assignments a LEFT JOIN public.custom_roles r ON r.id = a.custom_role_id
                        WHERE a.user_id = u.id AND a.tenant_id = p_tenant_id AND (a.role IS NOT NULL OR r.is_active)), '[]'::jsonb));
END $function$
;

-- Keep current access: Media follows Communication tools where a role or override set it.
update public.custom_roles
   set permissions = permissions || jsonb_build_object('media_management', permissions -> 'communication_tools')
 where permissions ? 'communication_tools' and not permissions ? 'media_management';

insert into public.user_fine_permissions (user_id, tenant_id, permission_key, level)
select f.user_id, f.tenant_id, 'media_management', f.level
  from public.user_fine_permissions f
 where f.permission_key = 'communication_tools'
on conflict (user_id, permission_key) do nothing;

-- Storage: same rules as 20261205090000, with Media for media files.
create or replace function private.media_bucket_can_write(p_bucket text, p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant text := (storage.foldername(p_name))[1];
begin
  if v_tenant is null or v_tenant = '' then
    return false;
  end if;
  return case p_bucket
    when 'sermon-audio'      then private.can_write_permission(v_tenant, 'media_management')
    when 'sermon-documents'  then private.can_write_permission(v_tenant, 'media_management')
    when 'sermon-thumbnails' then private.can_write_permission(v_tenant, 'media_management')
    when 'sermon-archives'   then private.can_write_permission(v_tenant, 'media_management')
    when 'church-audio'      then private.can_write_permission(v_tenant, 'media_management')
    when 'song-cover-art'    then private.can_write_permission(v_tenant, 'media_management')
    when 'church-media'      then private.can_write_permission(v_tenant, 'media_management')
                               or private.can_write_permission(v_tenant, 'church_settings')
    when 'church-video'      then private.can_write_permission(v_tenant, 'media_management')
                               or private.can_write_permission(v_tenant, 'groups_ministries')
    when 'resources'         then private.can_write_permission(v_tenant, 'groups_ministries')
    when 'quiz-covers'       then private.can_write_permission(v_tenant, 'groups_ministries')
    when 'facility-videos'   then private.can_manage_facility_bookings(v_tenant)
    else false
  end;
end;
$$;

create or replace function private.media_bucket_can_read(p_bucket text, p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant text := (storage.foldername(p_name))[1];
begin
  if v_tenant is null or v_tenant = '' then
    return false;
  end if;
  if p_bucket = 'sermon-archives' then
    return private.can_read_permission(v_tenant, 'media_management');
  end if;
  if p_bucket = 'survey-uploads' then
    return private.can_read_engagement_staff(v_tenant)
        or private.can_read_permission(v_tenant, 'communication_tools');
  end if;
  return private.actor_has_tenant(v_tenant) or private.member_has_tenant(v_tenant);
end;
$$;

-- Media access helpers for table rules.
create or replace function private.can_write_media(p_tenant_id text)
returns boolean language sql stable security definer set search_path = ''
as $$ select private.can_write_permission(p_tenant_id, 'media_management'); $$;

create or replace function private.can_read_media(p_tenant_id text)
returns boolean language sql stable security definer set search_path = ''
as $$ select private.can_read_permission(p_tenant_id, 'media_management'); $$;

revoke all on function private.can_write_media(text), private.can_read_media(text) from public, anon;
grant execute on function private.can_write_media(text), private.can_read_media(text) to authenticated;

-- Drop every existing rule on the media tables.
do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies
            where schemaname = 'public'
              and tablename in ('songs', 'set_lists', 'set_list_songs', 'setlist_change_history', 'setlist_collaborations', 'song_usage_analytics', 'user_song_preferences', 'media_assets', 'media_folders', 'studio_media', 'sermon_archives', 'sermons', 'sermon_series', 'media_albums', 'media_photos', 'church_media_items', 'media_categories')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

alter table public.songs enable row level security;
create policy songs_staff_read on public.songs for select to authenticated using (private.can_read_media(tenant_id::text));
create policy songs_staff_insert on public.songs for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy songs_staff_update on public.songs for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy songs_staff_delete on public.songs for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.set_lists enable row level security;
create policy set_lists_staff_read on public.set_lists for select to authenticated using (private.can_read_media(tenant_id::text));
create policy set_lists_staff_insert on public.set_lists for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy set_lists_staff_update on public.set_lists for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy set_lists_staff_delete on public.set_lists for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.song_usage_analytics enable row level security;
create policy song_usage_analytics_staff_read on public.song_usage_analytics for select to authenticated using (private.can_read_media(tenant_id::text));
create policy song_usage_analytics_staff_insert on public.song_usage_analytics for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy song_usage_analytics_staff_update on public.song_usage_analytics for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy song_usage_analytics_staff_delete on public.song_usage_analytics for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.media_assets enable row level security;
create policy media_assets_staff_read on public.media_assets for select to authenticated using (private.can_read_media(tenant_id::text));
create policy media_assets_staff_insert on public.media_assets for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy media_assets_staff_update on public.media_assets for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy media_assets_staff_delete on public.media_assets for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.media_folders enable row level security;
create policy media_folders_staff_read on public.media_folders for select to authenticated using (private.can_read_media(tenant_id::text));
create policy media_folders_staff_insert on public.media_folders for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy media_folders_staff_update on public.media_folders for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy media_folders_staff_delete on public.media_folders for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.studio_media enable row level security;
create policy studio_media_staff_read on public.studio_media for select to authenticated using (private.can_read_media(tenant_id::text));
create policy studio_media_staff_insert on public.studio_media for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy studio_media_staff_update on public.studio_media for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy studio_media_staff_delete on public.studio_media for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.sermon_archives enable row level security;
create policy sermon_archives_staff_read on public.sermon_archives for select to authenticated using (private.can_read_media(tenant_id::text));
create policy sermon_archives_staff_insert on public.sermon_archives for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy sermon_archives_staff_update on public.sermon_archives for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy sermon_archives_staff_delete on public.sermon_archives for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.sermons enable row level security;
create policy sermons_staff_read on public.sermons for select to authenticated using (private.can_read_media(tenant_id::text));
create policy sermons_staff_insert on public.sermons for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy sermons_staff_update on public.sermons for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy sermons_staff_delete on public.sermons for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.sermon_series enable row level security;
create policy sermon_series_staff_read on public.sermon_series for select to authenticated using (private.can_read_media(tenant_id::text));
create policy sermon_series_staff_insert on public.sermon_series for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy sermon_series_staff_update on public.sermon_series for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy sermon_series_staff_delete on public.sermon_series for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.media_albums enable row level security;
create policy media_albums_staff_read on public.media_albums for select to authenticated using (private.can_read_media(tenant_id::text));
create policy media_albums_staff_insert on public.media_albums for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy media_albums_staff_update on public.media_albums for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy media_albums_staff_delete on public.media_albums for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.media_photos enable row level security;
create policy media_photos_staff_read on public.media_photos for select to authenticated using (private.can_read_media(tenant_id::text));
create policy media_photos_staff_insert on public.media_photos for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy media_photos_staff_update on public.media_photos for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy media_photos_staff_delete on public.media_photos for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.church_media_items enable row level security;
create policy church_media_items_staff_read on public.church_media_items for select to authenticated using (private.can_read_media(tenant_id::text));
create policy church_media_items_staff_insert on public.church_media_items for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy church_media_items_staff_update on public.church_media_items for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy church_media_items_staff_delete on public.church_media_items for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.media_categories enable row level security;
create policy media_categories_staff_read on public.media_categories for select to authenticated using (private.can_read_media(tenant_id::text));
create policy media_categories_staff_insert on public.media_categories for insert to authenticated with check (private.can_write_media(tenant_id::text));
create policy media_categories_staff_update on public.media_categories for update to authenticated using (private.can_write_media(tenant_id::text)) with check (private.can_write_media(tenant_id::text));
create policy media_categories_staff_delete on public.media_categories for delete to authenticated using (private.can_write_media(tenant_id::text));

alter table public.set_list_songs enable row level security;
create policy set_list_songs_staff_read on public.set_list_songs for select to authenticated using (private.can_read_media((select s.tenant_id::text from public.set_lists s where s.id = set_list_songs.set_list_id)));
create policy set_list_songs_staff_insert on public.set_list_songs for insert to authenticated with check (private.can_write_media((select s.tenant_id::text from public.set_lists s where s.id = set_list_songs.set_list_id)));
create policy set_list_songs_staff_update on public.set_list_songs for update to authenticated using (private.can_write_media((select s.tenant_id::text from public.set_lists s where s.id = set_list_songs.set_list_id))) with check (private.can_write_media((select s.tenant_id::text from public.set_lists s where s.id = set_list_songs.set_list_id)));
create policy set_list_songs_staff_delete on public.set_list_songs for delete to authenticated using (private.can_write_media((select s.tenant_id::text from public.set_lists s where s.id = set_list_songs.set_list_id)));

alter table public.setlist_change_history enable row level security;
create policy setlist_change_history_staff_read on public.setlist_change_history for select to authenticated using (private.can_read_media((select s.tenant_id::text from public.set_lists s where s.id = setlist_change_history.setlist_id)));
create policy setlist_change_history_staff_insert on public.setlist_change_history for insert to authenticated with check (private.can_write_media((select s.tenant_id::text from public.set_lists s where s.id = setlist_change_history.setlist_id)));
create policy setlist_change_history_staff_update on public.setlist_change_history for update to authenticated using (private.can_write_media((select s.tenant_id::text from public.set_lists s where s.id = setlist_change_history.setlist_id))) with check (private.can_write_media((select s.tenant_id::text from public.set_lists s where s.id = setlist_change_history.setlist_id)));
create policy setlist_change_history_staff_delete on public.setlist_change_history for delete to authenticated using (private.can_write_media((select s.tenant_id::text from public.set_lists s where s.id = setlist_change_history.setlist_id)));

alter table public.setlist_collaborations enable row level security;
create policy setlist_collaborations_staff_read on public.setlist_collaborations for select to authenticated using (private.can_read_media((select s.tenant_id::text from public.set_lists s where s.id = setlist_collaborations.setlist_id)));
create policy setlist_collaborations_staff_insert on public.setlist_collaborations for insert to authenticated with check (private.can_write_media((select s.tenant_id::text from public.set_lists s where s.id = setlist_collaborations.setlist_id)));
create policy setlist_collaborations_staff_update on public.setlist_collaborations for update to authenticated using (private.can_write_media((select s.tenant_id::text from public.set_lists s where s.id = setlist_collaborations.setlist_id))) with check (private.can_write_media((select s.tenant_id::text from public.set_lists s where s.id = setlist_collaborations.setlist_id)));
create policy setlist_collaborations_staff_delete on public.setlist_collaborations for delete to authenticated using (private.can_write_media((select s.tenant_id::text from public.set_lists s where s.id = setlist_collaborations.setlist_id)));

-- Song preferences: each person's own, inside their church.
alter table public.user_song_preferences enable row level security;
create policy user_song_preferences_own on public.user_song_preferences for all to authenticated
  using (user_id::text = (select auth.uid())::text and private.can_read_media(tenant_id::text))
  with check (user_id::text = (select auth.uid())::text and private.can_read_media(tenant_id::text));

-- Portal members of the church.
create policy sermons_member_read on public.sermons for select to authenticated
  using (is_published and private.member_has_tenant(tenant_id::varchar));
create policy sermon_series_member_read on public.sermon_series for select to authenticated
  using (private.member_has_tenant(tenant_id::varchar));
create policy media_albums_member_read on public.media_albums for select to authenticated
  using (private.member_has_tenant(tenant_id::varchar));
create policy media_photos_member_read on public.media_photos for select to authenticated
  using (private.member_has_tenant(tenant_id::varchar));
create policy church_media_items_member_read on public.church_media_items for select to authenticated
  using (visibility in ('members', 'featured') and private.member_has_tenant(tenant_id::varchar));
create policy media_categories_member_read on public.media_categories for select to authenticated
  using (status = 'active' and private.member_has_tenant(tenant_id::varchar));
