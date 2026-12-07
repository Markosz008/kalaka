begin;

create or replace function public.is_beta_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and (coalesce(beta_approved, false) = true or coalesce(is_admin, false) = true)
      and coalesce(is_suspended, false) = false
  );
$$;

revoke all on function public.is_beta_member() from public;
grant execute on function public.is_beta_member() to anon, authenticated;

create or replace function public.protect_profile_columns()
returns trigger language plpgsql as $$
begin
  if current_user = 'authenticated' then
    if tg_op = 'INSERT' then
      new.ride_hearts := 0;
      new.favor_hearts := 0;
      new.strike_count := 0;
      new.is_suspended := false;
      new.is_admin := false;
      new.is_gps_local_verified := false;
      new.beta_approved := false;
      new.invited_by := null;
      new.invite_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    else
      new.ride_hearts := old.ride_hearts;
      new.favor_hearts := old.favor_hearts;
      new.strike_count := old.strike_count;
      new.is_suspended := old.is_suspended;
      new.is_admin := old.is_admin;
      new.is_gps_local_verified := old.is_gps_local_verified;
      new.beta_approved := old.beta_approved;
      new.invited_by := old.invited_by;
      new.invite_code := old.invite_code;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_protect_profile_columns on public.profiles;
create trigger trg_protect_profile_columns
  before insert or update on public.profiles
  for each row execute function public.protect_profile_columns();

create or replace function public.is_valid_radar_zone(p_category text, p_zone text)
returns boolean
language sql
immutable
as $$
  select case p_category
    when 'traffic' then p_zone in (
      '11-es út',
      'Pismány / Sztaravoda',
      'Izbég / Bükkös',
      'Belváros / Dunakorzó',
      'Pannóniatelep / Papírgyár'
    )
    when 'transit' then p_zone in (
      'H5 HÉV',
      'HÉV P+R parkoló',
      '878 / 879 busz',
      'Volánbusz / 11-es'
    )
    when 'utility' then p_zone in (
      'Pismány / Sztaravoda',
      'Izbég / Szarvashegy',
      'Belváros',
      'Püspökmajor',
      'Pannóniatelep / Tyúkosdűlő'
    )
    when 'local' then p_zone in (
      'Pismány',
      'Belváros / Duna-part',
      'Izbég / Bükkös',
      'Püspökmajor',
      'Pannóniatelep'
    )
    else false
  end;
$$;

drop policy if exists "Active users can insert road alerts" on public.road_alerts;
create policy "Beta members can insert valid road alerts"
  on public.road_alerts
  for insert
  to authenticated
  with check (
    auth.uid() = reporter_id
    and public.is_beta_member()
    and public.is_valid_radar_zone(category, zone)
    and confirm_count = 1
    and clear_count = 0
    and push_sent_at is null
    and char_length(coalesce(message, '')) between 4 and 220
  );

drop policy if exists "Authenticated can read alert votes" on public.road_alert_votes;
create policy "Beta members can read alert votes"
  on public.road_alert_votes
  for select
  to authenticated
  using (public.is_beta_member());

create or replace function public.submit_city_alert(
  p_category text,
  p_zone text,
  p_status_level text,
  p_message text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cat text := coalesce(nullif(trim(p_category), ''), 'traffic');
  v_zone text := coalesce(nullif(trim(p_zone), ''), '11-es út');
  v_level text := coalesce(nullif(trim(p_status_level), ''), 'warn');
  v_msg text := left(trim(coalesce(p_message, '')), 220);
  v_author text;
  v_ttl interval;
  v_existing record;
  v_new_id uuid;
  v_updates jsonb;
  v_confirm int;
  v_clear int;
  v_should_push boolean := false;
  v_recent_push boolean := false;
begin
  if v_uid is null then
    raise exception 'Bejelentkezés szükséges';
  end if;

  if not public.is_beta_member() then
    raise exception 'Csak jóváhagyott szentendrei közösségi tagok küldhetnek jelzést';
  end if;

  if not public.is_valid_radar_zone(v_cat, v_zone) then
    raise exception 'Érvénytelen kategória vagy zóna';
  end if;

  if v_level not in ('ok', 'warn', 'danger') then
    v_level := 'warn';
  end if;

  if char_length(v_msg) < 4 then
    raise exception 'Adj meg rövid leírást (legalább 4 karakter)';
  end if;

  select coalesce(nullif(display_name, ''), 'Helyi lakos')
    into v_author
    from public.profiles
   where id = v_uid;

  v_ttl := case v_cat
    when 'traffic' then interval '45 minutes'
    when 'transit' then interval '60 minutes'
    when 'utility' then interval '3 hours'
    when 'local'   then interval '6 hours'
    else interval '45 minutes'
  end;

  select *
    into v_existing
    from public.road_alerts
   where category = v_cat
     and zone = v_zone
     and expires_at > now()
     and status_level <> 'ok'
   order by created_at desc
   limit 1
   for update;

  if found then
    if v_level = 'ok' then
      return public.vote_city_alert(v_existing.id, 'clear', v_msg);
    end if;

    insert into public.road_alert_votes (alert_id, user_id, vote)
    values (v_existing.id, v_uid, 'confirm')
    on conflict (alert_id, user_id)
    do update set vote = 'confirm', created_at = now();

    select
      count(*) filter (where vote = 'confirm'),
      count(*) filter (where vote = 'clear')
      into v_confirm, v_clear
      from public.road_alert_votes
     where alert_id = v_existing.id;

    v_updates := coalesce(v_existing.updates, '[]'::jsonb);
    if lower(v_msg) <> lower(v_existing.message) then
      v_updates := v_updates || jsonb_build_array(
        jsonb_build_object(
          'text', v_msg,
          'author', coalesce(v_author, 'Helyi lakos'),
          'at', now()
        )
      );
      if jsonb_array_length(v_updates) > 6 then
        select jsonb_agg(elem)
          into v_updates
          from (
            select elem
              from jsonb_array_elements(v_updates) with ordinality as t(elem, ord)
             order by ord desc
             limit 6
          ) sub;
      end if;
    end if;

    select exists (
      select 1 from public.road_alerts
       where category = v_cat
         and zone = v_zone
         and push_sent_at is not null
         and push_sent_at > now() - interval '2 hours'
    ) into v_recent_push;

    if v_confirm >= 3 and v_existing.push_sent_at is null and not v_recent_push then
      v_should_push := true;
    end if;

    update public.road_alerts
       set status_level = case
             when v_level = 'danger' or status_level = 'danger' then 'danger'
             else 'warn'
           end,
           confirm_count = greatest(1, v_confirm),
           clear_count = v_clear,
           updates = v_updates,
           last_confirmed_at = now(),
           expires_at = greatest(expires_at, now() + v_ttl)
     where id = v_existing.id;

    return jsonb_build_object(
      'action', 'merged',
      'alert_id', v_existing.id,
      'confirm_count', greatest(1, v_confirm),
      'should_push', v_should_push
    );
  end if;

  if (
    select count(*) from public.road_alerts
     where reporter_id = v_uid
       and created_at > now() - interval '15 minutes'
  ) >= 4 then
    raise exception 'Túl sok jelzés rövid időn belül — várj pár percet';
  end if;

  insert into public.road_alerts (
    reporter_id,
    category,
    zone,
    status_level,
    message,
    confirm_count,
    clear_count,
    updates,
    last_confirmed_at,
    expires_at
  )
  values (
    v_uid,
    v_cat,
    v_zone,
    v_level,
    v_msg,
    1,
    0,
    '[]'::jsonb,
    now(),
    now() + case when v_level = 'ok' then interval '30 minutes' else v_ttl end
  )
  returning id into v_new_id;

  insert into public.road_alert_votes (alert_id, user_id, vote)
  values (v_new_id, v_uid, 'confirm')
  on conflict (alert_id, user_id) do nothing;

  return jsonb_build_object(
    'action', 'created',
    'alert_id', v_new_id,
    'confirm_count', 1,
    'should_push', false
  );
end;
$$;

create or replace function public.vote_city_alert(
  p_alert_id uuid,
  p_vote text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_alert record;
  v_author text;
  v_confirm int;
  v_clear int;
  v_updates jsonb;
  v_note text := left(trim(coalesce(p_note, '')), 180);
  v_ext interval;
  v_resolved boolean := false;
  v_should_push boolean := false;
  v_recent_push boolean := false;
begin
  if v_uid is null then
    raise exception 'Bejelentkezés szükséges';
  end if;

  if not public.is_beta_member() then
    raise exception 'Csak jóváhagyott szentendrei közösségi tagok szavazhatnak';
  end if;

  if p_vote not in ('confirm', 'clear') then
    raise exception 'Érvénytelen szavazat';
  end if;

  select *
    into v_alert
    from public.road_alerts
   where id = p_alert_id
     and expires_at > now()
   for update;

  if not found then
    raise exception 'Ez a jelzés már lejárt vagy lezárult';
  end if;

  insert into public.road_alert_votes (alert_id, user_id, vote)
  values (p_alert_id, v_uid, p_vote)
  on conflict (alert_id, user_id)
  do update set vote = excluded.vote, created_at = now();

  select
    count(*) filter (where vote = 'confirm'),
    count(*) filter (where vote = 'clear')
    into v_confirm, v_clear
    from public.road_alert_votes
   where alert_id = p_alert_id;

  v_updates := coalesce(v_alert.updates, '[]'::jsonb);
  if char_length(v_note) >= 3 then
    select coalesce(nullif(display_name, ''), 'Helyi lakos')
      into v_author
      from public.profiles
     where id = v_uid;

    v_updates := v_updates || jsonb_build_array(
      jsonb_build_object(
        'text', v_note,
        'author', coalesce(v_author, 'Helyi lakos'),
        'at', now()
      )
    );
  end if;

  if p_vote = 'confirm' then
    v_ext := case v_alert.category
      when 'traffic' then interval '30 minutes'
      when 'transit' then interval '45 minutes'
      when 'utility' then interval '2 hours'
      when 'local'   then interval '3 hours'
      else interval '30 minutes'
    end;

    select exists (
      select 1 from public.road_alerts
       where category = v_alert.category
         and zone = v_alert.zone
         and push_sent_at is not null
         and push_sent_at > now() - interval '2 hours'
    ) into v_recent_push;

    if v_confirm >= 3 and v_alert.push_sent_at is null and not v_recent_push then
      v_should_push := true;
    end if;

    update public.road_alerts
       set confirm_count = greatest(1, v_confirm),
           clear_count = v_clear,
           updates = v_updates,
           last_confirmed_at = now(),
           expires_at = greatest(expires_at, now() + v_ext)
     where id = p_alert_id;
  else
    if v_alert.reporter_id = v_uid
       or v_clear >= 3
       or (v_clear >= 2 and v_alert.last_confirmed_at < now() - interval '5 minutes') then
      v_resolved := true;
      update public.road_alerts
         set confirm_count = v_confirm,
             clear_count = v_clear,
             updates = v_updates,
             expires_at = now()
       where id = p_alert_id;
    else
      update public.road_alerts
         set confirm_count = v_confirm,
             clear_count = v_clear,
             updates = v_updates
       where id = p_alert_id;
    end if;
  end if;

  return jsonb_build_object(
    'alert_id', p_alert_id,
    'confirm_count', v_confirm,
    'clear_count', v_clear,
    'resolved', v_resolved,
    'should_push', v_should_push
  );
end;
$$;

create or replace function public.redeem_beta_invite(p_code text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(trim(coalesce(p_code, '')));
  v_group record;
  v_inviter record;
  v_already boolean;
  v_member_used integer := 0;
  v_headers jsonb;
  v_raw_ip text;
  v_ip_hash text;
  v_uid_key text;
  v_uid_attempts integer := 0;
  v_ip_attempts integer := 0;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Bejelentkezés szükséges.');
  end if;

  select beta_approved into v_already
  from public.profiles
  where id = v_uid;

  if v_already = true then
    return jsonb_build_object('ok', true, 'already_approved', true);
  end if;

  v_uid_key := 'uid:' || v_uid::text;
  v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  v_raw_ip := trim(
    split_part(
      coalesce(v_headers->>'cf-connecting-ip', v_headers->>'x-forwarded-for', ''),
      ',',
      1
    )
  );
  if v_raw_ip <> '' and lower(v_raw_ip) <> 'unknown' then
    v_ip_hash := md5(v_raw_ip);
  end if;

  delete from public.beta_invite_attempts
  where attempted_at < now() - interval '15 minutes';

  select count(*) into v_uid_attempts
  from public.beta_invite_attempts
  where ip_hash = v_uid_key
    and attempted_at > now() - interval '15 minutes';

  if v_uid_attempts >= 12 then
    return jsonb_build_object('ok', false, 'error', 'Túl sok próbálkozás, várj 15 percet és próbáld újra.');
  end if;

  if v_ip_hash is not null then
    select count(*) into v_ip_attempts
    from public.beta_invite_attempts
    where ip_hash = v_ip_hash
      and attempted_at > now() - interval '15 minutes';

    if v_ip_attempts >= 12 then
      return jsonb_build_object('ok', false, 'error', 'Túl sok próbálkozás, várj 15 percet és próbáld újra.');
    end if;
  end if;

  insert into public.beta_invite_attempts (ip_hash) values (v_uid_key);
  if v_ip_hash is not null then
    insert into public.beta_invite_attempts (ip_hash) values (v_ip_hash);
  end if;

  if length(v_code) < 3 then
    return jsonb_build_object('ok', false, 'error', 'Add meg az érvényes meghívókódot.');
  end if;

  select * into v_group
  from public.beta_invite_codes
  where code = v_code
    and is_active = true
    and used_count < max_uses
  for update;

  if found then
    update public.beta_invite_codes
      set used_count = used_count + 1
      where code = v_group.code;

    update public.profiles
      set beta_approved = true,
          invited_by = coalesce(invited_by, v_group.created_by)
      where id = v_uid;

    return jsonb_build_object('ok', true, 'source', 'group', 'label', v_group.label);
  end if;

  select id, display_name, is_admin into v_inviter
  from public.profiles
  where upper(invite_code) = v_code
    and id <> v_uid
    and (beta_approved = true or is_admin = true)
    and coalesce(is_suspended, false) = false
  limit 1
  for update;

  if found then
    if not coalesce(v_inviter.is_admin, false) then
      select count(*) into v_member_used
      from public.profiles
      where invited_by = v_inviter.id;

      if v_member_used >= 10 then
        return jsonb_build_object('ok', false, 'error', 'Ennek a meghívókódnak betelt a 10 fős kerete.');
      end if;
    end if;

    update public.profiles
      set beta_approved = true,
          invited_by = coalesce(invited_by, v_inviter.id)
      where id = v_uid;

    return jsonb_build_object('ok', true, 'source', 'member', 'inviter_name', v_inviter.display_name);
  end if;

  return jsonb_build_object('ok', false, 'error', 'Érvénytelen vagy már betelt meghívókód.');
end;
$function$;

drop function if exists public.verify_local_gps(double precision, double precision);

commit;
