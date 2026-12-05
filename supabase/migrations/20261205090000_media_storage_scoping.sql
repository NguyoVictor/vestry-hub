-- Media storage rules scoped to the church folder (5 Dec 2026, before media is switched on).
--
-- Audit on staging found these buckets let ANY signed-in user upload, overwrite-by-delete
-- or read anywhere in the bucket, across churches:
--   sermon-audio, sermon-documents, sermon-thumbnails, sermon-archives,
--   church-audio, church-video, quiz-covers, facility-videos;
-- survey-uploads let anyone upload anywhere and every signed-in user read every church's
-- survey files. Two buckets the app uploads to did not exist: church-media (Church Media
-- images, SEO share image) and resources (Discipleship Resources documents).
--
-- Every app upload path already starts with the church id ("<church id>/..."), except
-- public survey uploads, which now use "<church id>/<survey id>/..." (SurveyTake.tsx).
--
-- Who may write (same areas as the matching tables' rules):
--   sermons, church media, song art     -> communication_tools (as church_media_items, sermon_archives)
--   discipleship files, quiz covers      -> groups_ministries   (as discipleship_resources, quizzes)
--   church-video                         -> either (Church Media and Discipleship Resources)
--   church-media                         -> communication_tools or church_settings (SEO share image)
--   facility-videos                      -> facility managers (as facility-images / thumbnails)
-- Who may read through the API: people of that church (staff and members); sermon archives
-- and survey files: staff only. Public buckets still serve files by public URL.
-- The plan storage limit (storage_plan_quota_insert, restrictive) keeps applying on insert.
-- Rollback: drop the policies created here (the old ones are listed in the comments below).

-- Missing buckets used by the app.
insert into storage.buckets (id, name, public, file_size_limit)
values
  ('church-media', 'church-media', true, 10485760),
  ('resources', 'resources', false, 52428800)
on conflict (id) do nothing;

-- facility-videos is shown with public URLs like facility images and thumbnails;
-- as a private bucket the videos never played.
update storage.buckets set public = true where id = 'facility-videos';

-- Old open rules.
drop policy if exists "Authenticated users can delete sermon audio" on storage.objects;
drop policy if exists "Authenticated users can upload sermon audio" on storage.objects;
drop policy if exists "Authenticated users can read sermon audio" on storage.objects;
drop policy if exists "Authenticated users can delete sermon documents" on storage.objects;
drop policy if exists "Authenticated users can upload sermon documents" on storage.objects;
drop policy if exists "Authenticated users can read sermon documents" on storage.objects;
drop policy if exists "Authenticated users can delete sermon thumbnails" on storage.objects;
drop policy if exists "Authenticated users can upload sermon thumbnails" on storage.objects;
drop policy if exists "Public can read sermon thumbnails" on storage.objects;
drop policy if exists auth_delete_sermon_archives on storage.objects;
drop policy if exists auth_upload_sermon_archives on storage.objects;
drop policy if exists auth_read_sermon_archives on storage.objects;
drop policy if exists auth_delete_church_audio on storage.objects;
drop policy if exists auth_upload_church_audio on storage.objects;
drop policy if exists public_read_church_audio on storage.objects;
drop policy if exists auth_delete_church_video on storage.objects;
drop policy if exists auth_upload_church_video on storage.objects;
drop policy if exists public_read_church_video on storage.objects;
drop policy if exists auth_delete_quiz_covers on storage.objects;
drop policy if exists auth_upload_quiz_covers on storage.objects;
drop policy if exists public_read_quiz_covers on storage.objects;
drop policy if exists facility_videos_upload on storage.objects;
drop policy if exists facility_videos_read on storage.objects;
drop policy if exists survey_uploads_insert on storage.objects;
drop policy if exists survey_uploads_admin_read on storage.objects;
drop policy if exists song_cover_art_delete_policy on storage.objects;
drop policy if exists song_cover_art_upload_policy on storage.objects;
drop policy if exists song_cover_art_select_policy on storage.objects;
drop policy if exists song_cover_art_update_policy on storage.objects;
-- Left over from an earlier setup (the buckets were missing, so they had no effect yet).
drop policy if exists auth_delete_church_media on storage.objects;
drop policy if exists auth_upload_church_media on storage.objects;
drop policy if exists public_read_church_media on storage.objects;
drop policy if exists auth_delete_resources on storage.objects;
drop policy if exists auth_upload_resources on storage.objects;
drop policy if exists auth_read_resources on storage.objects;

-- One write rule and one read rule per bucket.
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
    when 'sermon-audio'      then private.can_write_permission(v_tenant, 'communication_tools')
    when 'sermon-documents'  then private.can_write_permission(v_tenant, 'communication_tools')
    when 'sermon-thumbnails' then private.can_write_permission(v_tenant, 'communication_tools')
    when 'sermon-archives'   then private.can_write_permission(v_tenant, 'communication_tools')
    when 'church-audio'      then private.can_write_permission(v_tenant, 'communication_tools')
    when 'song-cover-art'    then private.can_write_permission(v_tenant, 'communication_tools')
    when 'church-media'      then private.can_write_permission(v_tenant, 'communication_tools')
                               or private.can_write_permission(v_tenant, 'church_settings')
    when 'church-video'      then private.can_write_permission(v_tenant, 'communication_tools')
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
  if p_bucket in ('sermon-archives', 'survey-uploads') then
    return private.can_read_engagement_staff(v_tenant)
        or private.can_read_permission(v_tenant, 'communication_tools');
  end if;
  return private.actor_has_tenant(v_tenant);
end;
$$;

-- Public survey answers may attach a file only to a survey that is open to them.
create or replace function private.survey_upload_allowed(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_parts text[] := storage.foldername(p_name);
begin
  if coalesce(array_length(v_parts, 1), 0) < 2 then
    return false;
  end if;
  return private.member_can_view_survey(v_parts[2], v_parts[1]);
end;
$$;

revoke all on function private.media_bucket_can_write(text, text) from public;
revoke all on function private.media_bucket_can_read(text, text) from public;
revoke all on function private.survey_upload_allowed(text) from public;
grant execute on function private.media_bucket_can_write(text, text) to authenticated;
grant execute on function private.media_bucket_can_read(text, text) to authenticated;
grant execute on function private.survey_upload_allowed(text) to anon, authenticated;

drop policy if exists media_buckets_insert on storage.objects;
drop policy if exists media_buckets_update on storage.objects;
drop policy if exists media_buckets_delete on storage.objects;
drop policy if exists media_buckets_select on storage.objects;
drop policy if exists survey_uploads_answer_insert on storage.objects;
drop policy if exists survey_uploads_staff_read on storage.objects;

create policy media_buckets_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('sermon-audio', 'sermon-documents', 'sermon-thumbnails', 'sermon-archives',
                  'church-audio', 'church-video', 'church-media', 'song-cover-art',
                  'resources', 'quiz-covers', 'facility-videos')
    and private.media_bucket_can_write(bucket_id, name)
  );

create policy media_buckets_update on storage.objects
  for update to authenticated
  using (
    bucket_id in ('sermon-audio', 'sermon-documents', 'sermon-thumbnails', 'sermon-archives',
                  'church-audio', 'church-video', 'church-media', 'song-cover-art',
                  'resources', 'quiz-covers', 'facility-videos')
    and private.media_bucket_can_write(bucket_id, name)
  )
  with check (
    bucket_id in ('sermon-audio', 'sermon-documents', 'sermon-thumbnails', 'sermon-archives',
                  'church-audio', 'church-video', 'church-media', 'song-cover-art',
                  'resources', 'quiz-covers', 'facility-videos')
    and private.media_bucket_can_write(bucket_id, name)
  );

create policy media_buckets_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id in ('sermon-audio', 'sermon-documents', 'sermon-thumbnails', 'sermon-archives',
                  'church-audio', 'church-video', 'church-media', 'song-cover-art',
                  'resources', 'quiz-covers', 'facility-videos')
    and private.media_bucket_can_write(bucket_id, name)
  );

create policy media_buckets_select on storage.objects
  for select to authenticated
  using (
    bucket_id in ('sermon-audio', 'sermon-documents', 'sermon-thumbnails', 'sermon-archives',
                  'church-audio', 'church-video', 'church-media', 'song-cover-art',
                  'resources', 'quiz-covers', 'facility-videos', 'survey-uploads')
    and private.media_bucket_can_read(bucket_id, name)
  );

create policy survey_uploads_answer_insert on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'survey-uploads' and private.survey_upload_allowed(name));
