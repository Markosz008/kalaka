begin;

create or replace function public.is_admin_user()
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
      and coalesce(is_admin, false) = true
      and coalesce(is_suspended, false) = false
  );
$$;

revoke all on function public.is_admin_user() from public;
grant execute on function public.is_admin_user() to authenticated;

create or replace function public.mask_public_address(p_addr text)
returns text
language plpgsql
immutable
as $$
declare
  v_clean text;
begin
  if p_addr is null then
    return null;
  end if;
  v_clean := trim(p_addr);
  v_clean := regexp_replace(v_clean, '\s+\d{1,4}[a-zA-Z]?(/\d+[a-zA-Z]?)?(-\d{1,4}[a-zA-Z]?)?\.?(?=\s*,)', '', 'g');
  v_clean := regexp_replace(v_clean, '[,\s]+\d{1,4}[a-zA-Z]?(/\d+[a-zA-Z]?)?(-\d{1,4}[a-zA-Z]?)?\.?\s*$', '');
  v_clean := trim(both ' ,' from v_clean);
  if v_clean = '' then
    return trim(p_addr);
  end if;
  return v_clean;
end;
$$;

create or replace function public.sanitize_ride_privacy()
returns trigger
language plpgsql
as $$
begin
  if new.origin_text is not null then
    new.origin_text := public.mask_public_address(new.origin_text);
  end if;

  if new.dest_text is not null then
    new.dest_text := public.mask_public_address(new.dest_text);
  end if;

  if new.origin_lat is not null then
    new.origin_lat := round((new.origin_lat * 500)::numeric)::double precision / 500.0;
  end if;
  if new.origin_lng is not null then
    new.origin_lng := round((new.origin_lng * 500)::numeric)::double precision / 500.0;
  end if;
  if new.dest_lat is not null then
    new.dest_lat := round((new.dest_lat * 500)::numeric)::double precision / 500.0;
  end if;
  if new.dest_lng is not null then
    new.dest_lng := round((new.dest_lng * 500)::numeric)::double precision / 500.0;
  end if;

  if new.origin_lat is not null and new.origin_lng is not null then
    new.origin_geom := public.st_setsrid(public.st_makepoint(new.origin_lng, new.origin_lat), 4326)::public.geography;
  end if;
  if new.dest_lat is not null and new.dest_lng is not null then
    new.dest_geom := public.st_setsrid(public.st_makepoint(new.dest_lng, new.dest_lat), 4326)::public.geography;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sanitize_ride_privacy on public.rides;
create trigger trg_sanitize_ride_privacy
  before insert or update on public.rides
  for each row execute function public.sanitize_ride_privacy();

update public.rides
set
  origin_text = public.mask_public_address(origin_text),
  dest_text = public.mask_public_address(dest_text),
  origin_lat = case when origin_lat is not null then round((origin_lat * 500)::numeric)::double precision / 500.0 else null end,
  origin_lng = case when origin_lng is not null then round((origin_lng * 500)::numeric)::double precision / 500.0 else null end,
  dest_lat = case when dest_lat is not null then round((dest_lat * 500)::numeric)::double precision / 500.0 else null end,
  dest_lng = case when dest_lng is not null then round((dest_lng * 500)::numeric)::double precision / 500.0 else null end;

alter table public.messages
  add column if not exists notified_at timestamptz;

create or replace function public.protect_message_notified_at()
returns trigger
language plpgsql
as $$
begin
  if current_user = 'authenticated' then
    if tg_op = 'INSERT' then
      new.notified_at := null;
    else
      new.notified_at := old.notified_at;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_message_notified_at on public.messages;
create trigger trg_protect_message_notified_at
  before insert or update on public.messages
  for each row execute function public.protect_message_notified_at();

alter table public.profiles
  add column if not exists email_notifications_enabled boolean not null default true;

grant select (email_notifications_enabled) on public.profiles to authenticated;

create or replace function public.guard_agreement_update()
returns trigger
language plpgsql
as $$
declare
  v_is_admin boolean := public.is_admin_user();
begin
  if current_user = 'authenticated' then
    if new.requester_id is distinct from old.requester_id
       or new.helper_id is distinct from old.helper_id
       or new.ride_id is distinct from old.ride_id
       or new.favor_id is distinct from old.favor_id
       or new.pro_id is distinct from old.pro_id then
      raise exception 'A megállapodás résztvevői nem módosíthatók';
    end if;

    if new.requester_agreed is distinct from old.requester_agreed
       and auth.uid() is distinct from old.requester_id then
      raise exception 'Ezt csak a kérő erősítheti meg';
    end if;

    if new.helper_agreed is distinct from old.helper_agreed
       and auth.uid() is distinct from old.helper_id then
      raise exception 'Ezt csak a segítő erősítheti meg';
    end if;

    if new.status = 'completed' and old.status is distinct from new.status
       and auth.uid() is distinct from old.requester_id then
      raise exception 'A teljesítést csak a kérő zárhatja le';
    end if;

    if new.status in ('cancelled', 'completed', 'arrived') then
      new.driver_lat := null;
      new.driver_lng := null;
      new.driver_updated_at := null;
      new.passenger_lat := null;
      new.passenger_lng := null;
    else
      if (new.driver_lat is distinct from old.driver_lat
          or new.driver_lng is distinct from old.driver_lng
          or new.driver_updated_at is distinct from old.driver_updated_at)
         and auth.uid() is distinct from old.helper_id
         and not v_is_admin then
        raise exception 'A sofőr élő pozícióját csak a sofőr frissítheti';
      end if;

      if (new.passenger_lat is distinct from old.passenger_lat
          or new.passenger_lng is distinct from old.passenger_lng)
         and auth.uid() is distinct from old.requester_id
         and not v_is_admin then
        raise exception 'Az utas pozícióját csak az utas frissítheti';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop policy if exists "Anyone can read kudos" on public.kudos;
drop policy if exists "Kudos viewable by authenticated" on public.kudos;
drop policy if exists "Only requester can insert kudos" on public.kudos;
create policy "Beta members can read kudos"
  on public.kudos
  for select
  to authenticated
  using (public.is_beta_member());

drop policy if exists "Anyone can read pro endorsements" on public.pro_endorsements;
create policy "Beta members can read pro endorsements"
  on public.pro_endorsements
  for select
  to authenticated
  using (public.is_beta_member());

drop policy if exists "Parties can update own agreements" on public.agreements;
drop policy if exists "Parties can view own agreements" on public.agreements;

drop policy if exists local_pros_owner_update on public.local_pros;
create policy local_pros_owner_update
  on public.local_pros
  for update
  to authenticated
  using (auth.uid() = owner_id or public.is_admin_user())
  with check (auth.uid() = owner_id or public.is_admin_user());

drop policy if exists local_pros_owner_delete on public.local_pros;
create policy local_pros_owner_delete
  on public.local_pros
  for delete
  to authenticated
  using (auth.uid() = owner_id or public.is_admin_user());

drop policy if exists "Require beta member" on public.rides;
create policy "Require beta member" on public.rides as restrictive for all to authenticated using (public.is_beta_member()) with check (public.is_beta_member());

drop policy if exists "Require beta member" on public.favors;
create policy "Require beta member" on public.favors as restrictive for all to authenticated using (public.is_beta_member()) with check (public.is_beta_member());

drop policy if exists "Require beta member" on public.agreements;
create policy "Require beta member" on public.agreements as restrictive for all to authenticated using (public.is_beta_member()) with check (public.is_beta_member());

drop policy if exists "Require beta member" on public.messages;
create policy "Require beta member" on public.messages as restrictive for all to authenticated using (public.is_beta_member()) with check (public.is_beta_member());

drop policy if exists "Require beta member" on public.kudos;
create policy "Require beta member" on public.kudos as restrictive for all to authenticated using (public.is_beta_member()) with check (public.is_beta_member());

drop policy if exists "Require beta member" on public.local_pros;
create policy "Require beta member" on public.local_pros as restrictive for all to authenticated using (public.is_beta_member()) with check (public.is_beta_member());

drop policy if exists "Require beta member" on public.pro_endorsements;
create policy "Require beta member" on public.pro_endorsements as restrictive for all to authenticated using (public.is_beta_member()) with check (public.is_beta_member());

drop policy if exists "Require beta member" on public.pro_interactions;
create policy "Require beta member" on public.pro_interactions as restrictive for all to authenticated using (public.is_beta_member()) with check (public.is_beta_member());

drop policy if exists "Require beta member" on public.pro_claim_requests;
create policy "Require beta member" on public.pro_claim_requests as restrictive for all to authenticated using (public.is_beta_member()) with check (public.is_beta_member());

drop policy if exists "Require beta member" on public.road_alerts;
create policy "Require beta member" on public.road_alerts as restrictive for all to authenticated using (public.is_beta_member()) with check (public.is_beta_member());

drop policy if exists "Require beta member" on public.road_alert_votes;
create policy "Require beta member" on public.road_alert_votes as restrictive for all to authenticated using (public.is_beta_member()) with check (public.is_beta_member());

create or replace function public.sync_profile_hearts_on_kudos()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_receiver uuid := coalesce(new.receiver_id, old.receiver_id);
begin
  if v_receiver is not null then
    update public.profiles p
       set ride_hearts = (
             select count(*) from public.kudos k
              where k.receiver_id = p.id and k.kudos_type = 'ride'
           ),
           favor_hearts = (
             select count(*) from public.kudos k
              where k.receiver_id = p.id and k.kudos_type = 'favor'
           )
     where p.id = v_receiver;
  end if;

  if tg_op = 'INSERT' and new.agreement_id is not null then
    update public.agreements
       set status = 'completed'
     where id = new.agreement_id and status <> 'completed';
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_sync_profile_hearts_on_kudos on public.kudos;
create trigger trg_sync_profile_hearts_on_kudos
  after insert or delete on public.kudos
  for each row execute function public.sync_profile_hearts_on_kudos();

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

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Bejelentkezés szükséges';
  end if;

  delete from public.push_subscriptions where user_id = v_uid;
  delete from public.road_alert_votes where user_id = v_uid;
  delete from public.reports where reporter_id = v_uid;
  delete from public.pro_claim_requests where claimant_id = v_uid;
  delete from public.messages where sender_id = v_uid;
  delete from public.road_alerts where reporter_id = v_uid;
  delete from public.pro_endorsements where user_id = v_uid;
  delete from public.pro_interactions where user_id = v_uid;
  delete from public.kudos where giver_id = v_uid or receiver_id = v_uid;
  delete from public.agreements where requester_id = v_uid or helper_id = v_uid;
  delete from public.rides where user_id = v_uid;
  delete from public.favors where user_id = v_uid;
  delete from public.local_pros where owner_id = v_uid;
  delete from public.profiles where id = v_uid;
  delete from auth.users where id = v_uid;
end;
$$;

commit;
