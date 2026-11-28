-- Public sermon previews (user decision 28 Nov 2026): anyone visiting a church's
-- public sermons page sees each PUBLISHED sermon's topic (title) and the first 10
-- sentences only. The sermons table stays members-only (RLS unchanged); these
-- functions return a fixed, safe set of fields: no manuscript, notes, media
-- links, files or drafts.

create or replace function private.first_sentences(p_text text, p_count integer default 10)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(left(string_agg(btrim(r.m[1]), ' ' order by r.ord), 2000), '')
  from regexp_matches(
         -- strip HTML tags and collapse whitespace first
         regexp_replace(regexp_replace(coalesce(p_text, ''), '<[^>]*>', ' ', 'g'), '\s+', ' ', 'g'),
         '([^.!?]+(?:[.!?]+["'')\]]*|$))', 'g'
       ) with ordinality as r(m, ord)
  where r.ord <= greatest(1, least(p_count, 10))
    and btrim(r.m[1]) <> '';
$$;
revoke all on function private.first_sentences(text, integer) from public, anon, authenticated;

create or replace function public.public_sermons(p_tenant_id text)
returns table (
  id text, title text, sermon_date date, speaker text, series text,
  scripture_reference text, thumbnail_url text, excerpt text
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id::text, s.title, s.sermon_date::date, s.speaker, s.series,
         s.scripture_reference, s.thumbnail_url,
         private.first_sentences(coalesce(nullif(btrim(s.introduction), ''), s.manuscript), 10)
  from public.sermons s
  where s.tenant_id::text = p_tenant_id
    and s.is_published is true
  order by s.sermon_date desc nulls last, s.created_at desc
  limit 200;
$$;

create or replace function public.public_sermon(p_tenant_id text, p_sermon_id text)
returns table (
  id text, title text, sermon_date date, speaker text, series text,
  scripture_reference text, thumbnail_url text, excerpt text
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id::text, s.title, s.sermon_date::date, s.speaker, s.series,
         s.scripture_reference, s.thumbnail_url,
         private.first_sentences(coalesce(nullif(btrim(s.introduction), ''), s.manuscript), 10)
  from public.sermons s
  where s.tenant_id::text = p_tenant_id
    and s.id::text = p_sermon_id
    and s.is_published is true;
$$;

revoke all on function public.public_sermons(text) from public;
revoke all on function public.public_sermon(text, text) from public;
grant execute on function public.public_sermons(text) to anon, authenticated;
grant execute on function public.public_sermon(text, text) to anon, authenticated;
