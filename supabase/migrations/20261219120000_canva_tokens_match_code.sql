-- 19 Dec 2026: Canva connect never saved. Staging's canva_tokens came from the April
-- design (user_id NOT NULL, UNIQUE (tenant_id, user_id), no canva_user_* columns); the May
-- migration used CREATE TABLE IF NOT EXISTS and was skipped. canva-api selects
-- canva_user_name/email (400 every time) and canva-callback upserts on tenant_id.
-- This adds the missing columns and one connection per church. The table is
-- service-only (no browser grants) and was empty when this was written.
-- Also: Canva sign-in may take up to 30 minutes (first-time Canva login took 34).

alter table public.canva_tokens add column if not exists canva_user_id varchar;
alter table public.canva_tokens add column if not exists canva_user_name varchar;
alter table public.canva_tokens add column if not exists canva_user_email varchar;

do $$
begin
  if exists (select 1 from public.canva_tokens group by tenant_id having count(*) > 1) then
    raise exception 'canva_tokens has more than one connection for a church; resolve before adding UNIQUE (tenant_id)';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.canva_tokens'::regclass and conname = 'canva_tokens_tenant_id_key') then
    alter table public.canva_tokens add constraint canva_tokens_tenant_id_key unique (tenant_id);
  end if;
end $$;

alter table private.canva_oauth_states alter column expires_at set default now() + interval '30 minutes';
