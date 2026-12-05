-- Song Library set lists (Finding 12): save a set list's songs and their order in ONE
-- transaction, so a failed save never leaves the set list empty. SECURITY INVOKER:
-- the caller's own table rules apply (Media permission, own church only).
create or replace function public.save_set_list_order(p_set_list_id text, p_song_ids text[], p_keys text[] default null)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_tenant text;
  n integer := coalesce(array_length(p_song_ids, 1), 0);
begin
  select s.tenant_id::text into v_tenant from public.set_lists s where s.id = p_set_list_id;
  if v_tenant is null then
    raise exception 'Set list not found.' using errcode = 'P0002';
  end if;
  if n > 0 and (select count(*) from public.songs so where so.id = any(p_song_ids) and so.tenant_id::text = v_tenant) <> n then
    raise exception 'Every song must be a song of this church, listed once.' using errcode = '22023';
  end if;
  delete from public.set_list_songs where set_list_id = p_set_list_id;
  insert into public.set_list_songs (set_list_id, song_id, position, key_override)
  select p_set_list_id, x.song_id, x.ord::integer, nullif(btrim(p_keys[x.ord]), '')
    from unnest(p_song_ids) with ordinality as x(song_id, ord);
  return n;
end;
$$;

revoke all on function public.save_set_list_order(text, text[], text[]) from public, anon;
grant execute on function public.save_set_list_order(text, text[], text[]) to authenticated;
