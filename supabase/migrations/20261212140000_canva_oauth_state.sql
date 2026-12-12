-- 12 Dec 2026: Canva sign-in (Graphics Studio). The OAuth state used to carry the
-- church id and the PKCE code verifier in plain base64, and the callback trusted it, so
-- anyone could link their own Canva account to another church. Now the state is a random
-- single-use value; only its hash is stored, with the church, the person who started the
-- sign-in, the verifier and the exact redirect address; it expires after 10 minutes.
-- canva_tokens stays service-only (no browser access).

create table if not exists private.canva_oauth_states (
  state_hash text primary key,
  tenant_id text not null,
  user_id uuid not null,
  code_verifier text not null,
  redirect_uri text not null,
  expires_at timestamptz not null default now() + interval '10 minutes'
);
revoke all on private.canva_oauth_states from public, anon, authenticated;

create or replace function public.canva_begin_oauth(p_state_hash text, p_tenant_id text, p_user_id uuid, p_code_verifier text, p_redirect_uri text)
returns void language plpgsql security definer set search_path = '' as $fn$
begin
  if p_state_hash !~ '^[0-9a-f]{64}$' or length(coalesce(p_code_verifier, '')) < 43 or p_redirect_uri !~ '^https?://' then
    raise exception 'Invalid Canva sign-in request.' using errcode = '22023';
  end if;
  delete from private.canva_oauth_states where expires_at < now() or (user_id = p_user_id and tenant_id = p_tenant_id);
  insert into private.canva_oauth_states(state_hash, tenant_id, user_id, code_verifier, redirect_uri)
  values (p_state_hash, p_tenant_id, p_user_id, p_code_verifier, p_redirect_uri);
end $fn$;

-- Single use: the row is deleted whether or not it matches the person.
create or replace function public.canva_take_oauth_state(p_state_hash text, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare s private.canva_oauth_states;
begin
  delete from private.canva_oauth_states where state_hash = p_state_hash returning * into s;
  if s.state_hash is null or s.expires_at < now() or s.user_id <> p_user_id then
    return null;
  end if;
  return jsonb_build_object('tenant_id', s.tenant_id, 'code_verifier', s.code_verifier, 'redirect_uri', s.redirect_uri);
end $fn$;

revoke all on function public.canva_begin_oauth(text, text, uuid, text, text), public.canva_take_oauth_state(text, uuid) from public, anon, authenticated;
grant execute on function public.canva_begin_oauth(text, text, uuid, text, text), public.canva_take_oauth_state(text, uuid) to service_role;

revoke all on public.canva_tokens from anon, authenticated;
