-- 18 Dec 2026, user decision A (Finding 1 everywhere): a member's status and
-- membership_status must NOT block an otherwise valid member. Portal access is
-- decided by the provisioned member_auth_memberships link (as member-login,
-- member-session-context and register-device-token already do).
-- Before this, the database treated an "inactive" member who could sign in as
-- nobody: starting a conversation was refused (403 on staging), and the same
-- identity rules guard giving declarations and other member actions.
-- Also: member_session_member_id compared the stored hashed session token with
-- the raw x-member-session header, so that path never matched; it now hashes.
-- Signatures, security definer, search_path and grants are unchanged
-- (CREATE OR REPLACE keeps grants). Rollback: docs/recovery/rollback/20261218_pre_finding1_member_status.sql

CREATE OR REPLACE FUNCTION private.member_session_member_id(p_tenant_id character varying)
 RETURNS character varying
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
  select ms.member_id
  from public.member_sessions ms
  join public.members m on m.id=ms.member_id and m.tenant_id=ms.tenant_id
  -- 18 Dec 2026: member-login stores 'sha256:<hex>' of the token; the header
  -- carries the raw token, so hash it before comparing (it never matched before).
  where ms.session_token='sha256:'||encode(sha256(convert_to(private.member_session_token(),'UTF8')),'hex')
    and ms.tenant_id=p_tenant_id
    and ms.expires_at>now()
    and exists (select 1 from public.member_auth_memberships mam where mam.member_id=m.id and mam.tenant_id=m.tenant_id)
  order by ms.expires_at desc limit 1;
$function$;

CREATE OR REPLACE FUNCTION private.messaging_actor_id(p_tenant_id text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (
      select u.id
      from public.users u
      where u.id = (select auth.uid())::text
        and u.tenant_id = p_tenant_id
        and u.status = 'active'
      limit 1
    ),
    (
      select mam.member_id
      from public.member_auth_memberships mam
      join public.members m
        on m.id = mam.member_id
       and m.tenant_id = mam.tenant_id
      where mam.auth_user_id = (select auth.uid())
        and mam.tenant_id = p_tenant_id
      limit 1
    ),
    private.member_session_member_id(p_tenant_id)
  );
$function$;

CREATE OR REPLACE FUNCTION private.messaging_actor_belongs_to_tenant(p_actor_id text, p_tenant_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.users u
    where u.id = p_actor_id
      and u.tenant_id = p_tenant_id
      and u.status = 'active'
  ) or exists (
    select 1 from public.members m
    where m.id = p_actor_id
      and m.tenant_id = p_tenant_id
  );
$function$;

CREATE OR REPLACE FUNCTION private.actor_has_tenant(p_tenant_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
  select
    private.is_platform_super_admin()
    or exists (
      select 1 from public.users u
      where u.id = (select auth.uid())::text
        and u.tenant_id = p_tenant_id
        and u.status = 'active'
    )
    or exists (
      select 1 from public.members m
      where m.user_id = (select auth.uid())::text
        and m.tenant_id = p_tenant_id
    );
$function$;

CREATE OR REPLACE FUNCTION private.get_messaging_actor_directory(p_tenant_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor text; v_result jsonb;
begin
  v_actor := private.messaging_actor_id(p_tenant_id);
  if v_actor is null then raise exception 'Messaging identity is not authorized.' using errcode='42501'; end if;
  with visible_actor_ids as (
    select distinct cp.user_id
    from public.conversation_participants cp
    join public.conversations c on c.id=cp.conversation_id
    where c.tenant_id=p_tenant_id
      and private.messaging_is_participant(c.id,c.tenant_id)
  ),
  actors as (
    select u.id,nullif(trim(concat_ws(' ',u.first_name,u.last_name)),'') as display_name,
           'staff'::text as actor_type,u.role
    from public.users u join visible_actor_ids v on v.user_id=u.id
    where u.tenant_id=p_tenant_id and u.status='active'
    union all
    select m.id,nullif(trim(concat_ws(' ',m.first_name,m.last_name)),'') as display_name,
           'member'::text as actor_type,null::text as role
    from public.members m join visible_actor_ids v on v.user_id=m.id
    where m.tenant_id=p_tenant_id
      and not exists (
        select 1 from public.users u
        where u.id=m.id and u.tenant_id=p_tenant_id and u.status='active'
      )
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id',id,'display_name',coalesce(display_name,'Team member'),
        'actor_type',actor_type,'role',role
      )
      order by lower(coalesce(display_name,''))
    ),'[]'::jsonb
  ) into v_result from actors;
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION private.messaging_conversation_after_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor text;
begin
  v_actor := private.messaging_actor_id(new.tenant_id);

  if v_actor is not null and not coalesce(new.is_staff_directory,false) then
    insert into public.conversation_participants(conversation_id,user_id,unread_count,joined_at)
    values(new.id,v_actor,0,now())
    on conflict (conversation_id,user_id) do nothing;
  end if;

  if new.type='direct'
     and not coalesce(new.is_staff_directory,false)
     and new.staff_user_id is not null
     and exists (
       select 1 from public.users u
       where u.id=new.staff_user_id
         and u.tenant_id=new.tenant_id
         and u.status='active'
         and length(trim(coalesce(u.role,'')))>0
         and lower(coalesce(u.role,'')) not in ('member','guest')
     ) then
    insert into public.conversation_participants(conversation_id,user_id,unread_count,joined_at)
    values(new.id,new.staff_user_id,0,now())
    on conflict (conversation_id,user_id) do nothing;
  end if;

  if coalesce(new.is_forum,false) then
    insert into public.conversation_participants(conversation_id,user_id,unread_count,joined_at)
    select new.id,u.id,0,now()
    from public.users u
    where u.tenant_id=new.tenant_id
      and u.status='active'
    on conflict (conversation_id,user_id) do nothing;

    insert into public.conversation_participants(conversation_id,user_id,unread_count,joined_at)
    select new.id,m.id,0,now()
    from public.members m
    where m.tenant_id=new.tenant_id
    on conflict (conversation_id,user_id) do nothing;
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.member_declare_gift(p_tenant_id text, p_amount numeric, p_giving_type text, p_payment_method text, p_given_on date DEFAULT NULL::date, p_reference text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_member text; v_open int; v_id text; v_date date := coalesce(p_given_on, current_date);
BEGIN
  SELECT mam.member_id INTO v_member
    FROM public.member_auth_memberships mam
    JOIN public.members m ON m.id = mam.member_id AND m.tenant_id = mam.tenant_id
   WHERE mam.auth_user_id = (SELECT auth.uid()) AND (mam.tenant_id)::text = p_tenant_id
   LIMIT 1;
  IF v_member IS NULL THEN v_member := private.member_session_member_id(p_tenant_id); END IF;
  IF v_member IS NULL THEN RAISE EXCEPTION 'Only members of this church can record a gift.' USING ERRCODE = '42501'; END IF;

  IF p_amount IS NULL OR p_amount < 1 OR p_amount > 1000000 THEN
    RAISE EXCEPTION 'Enter an amount between 1 and 1,000,000.' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method NOT IN ('cash', 'bank_transfer', 'cheque') THEN
    RAISE EXCEPTION 'Choose cash, bank transfer or cheque.' USING ERRCODE = '22023';
  END IF;
  IF p_giving_type NOT IN ('tithe', 'offering', 'pledge_payment', 'special_donation') THEN
    RAISE EXCEPTION 'Choose a giving type.' USING ERRCODE = '22023';
  END IF;
  IF v_date > current_date + 1 OR v_date < current_date - 90 THEN
    RAISE EXCEPTION 'The date must be within the last 90 days.' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_open FROM public.giving_records
   WHERE (tenant_id)::text = p_tenant_id AND member_id = v_member AND submitted_by_member AND payment_status = 'pending';
  IF v_open >= 10 THEN
    RAISE EXCEPTION 'You already have 10 gifts awaiting confirmation. Please wait for the finance team.' USING ERRCODE = '53400';
  END IF;

  INSERT INTO public.giving_records(tenant_id, member_id, amount, currency, giving_type, payment_method, payment_status,
                                    given_at, external_reference, notes, submitted_by_member, payment_provider)
  VALUES (p_tenant_id, v_member, round(p_amount, 2), 'KES', p_giving_type::public.giving_type_enum,
          p_payment_method::public.payment_method_enum, 'pending', v_date,
          nullif(left(btrim(coalesce(p_reference, '')), 60), ''), nullif(left(btrim(coalesce(p_note, '')), 300), ''),
          true, 'member_declared')
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'payment_status', 'pending');
END $function$;
