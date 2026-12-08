-- Fuvarok férőhelye és a megállapodások állapotváltásai – az adatbázis dönt, nem a telefon.
--
-- 1) Férőhely-ellenőrzés: megállapodni csak akkor lehet, ha van még hely.
--    "Van hely" fuvarnál a kiírt helyek száma, "Utat keres" fuvarnál 1 sofőr a keret.
--    A fuvar sorát zároljuk, így két egyszerre érkező jóváhagyás sem foglalhatja el ugyanazt a helyet.
-- 2) Ha a fuvar betelt (nem rendszeres fuvarnál), a státusza 'matched' lesz: mások listájából eltűnik.
--    Ha valaki lemond és felszabadul a hely, visszaáll 'open'-re.
-- 3) A többi, még csak egyeztető chat a betelés pillanatában automatikusan lezárul,
--    és rendszerüzenetet kap ("Ez a fuvar közben betelt…").
-- 4) Állapotszabályok (az app mai működését pontosan követve):
--      chatting  → agreed     mindkét fél jóváhagyott (szakinál: a szaki fogadja el)
--      agreed    → started    csak a sofőr (helper), csak fuvarnál
--      started   → arrived    csak a sofőr
--      agreed/started/arrived → completed   csak a kérő (requester)
--      chatting/agreed/started/arrived → cancelled   bármelyik fél
--    Minden más állapotváltás tiltott. Lezárt (completed / cancelled) megállapodás nem nyitható újra.
--    "Utat keres" fuvarnál a hirdető (requester) elfogadásakor a sofőr jóváhagyását is beállíthatja,
--    mert a sofőr maga jelentkezett – az app eddig is így működött, de a trigger tiltotta.
-- A háttérfolyamatok (pl. a köszönet utáni automatikus lezárás) SECURITY DEFINER-rel futnak,
-- rájuk ezek a szabályok nem vonatkoznak (current_user <> 'authenticated').

begin;

-- 1) Szabad hely számítása, a fuvar sorának zárolásával --------------------------------------
create or replace function public.ride_seats_left(p_ride_id uuid, p_exclude_agreement uuid default null)
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_kind public.ride_kind;
  v_is_recurring boolean;
  v_init integer;
  v_capacity integer;
  v_used integer;
begin
  select kind, is_recurring, greatest(coalesce(initial_seats, seats, 1), 1)
    into v_kind, v_is_recurring, v_init
  from public.rides
  where id = p_ride_id
  for update;

  if not found then
    return 0;
  end if;

  v_capacity := case when v_kind = 'ask' then 1 else v_init end;

  select count(*) into v_used
  from public.agreements
  where ride_id = p_ride_id
    and id is distinct from p_exclude_agreement
    and status in ('agreed', 'started', 'arrived', 'completed')
    and (not v_is_recurring or created_at::date = current_date);

  return v_capacity - v_used;
end;
$$;

revoke all on function public.ride_seats_left(uuid, uuid) from public, anon;
grant execute on function public.ride_seats_left(uuid, uuid) to authenticated, service_role;

-- 2) Állapotszabályok + férőhely a meglévő védő triggerben ----------------------------------
create or replace function public.guard_agreement_update()
returns trigger
language plpgsql
as $$
declare
  v_is_admin boolean := public.is_admin_user();
  v_uid uuid := auth.uid();
  v_ride_kind public.ride_kind;
  v_ok boolean;
begin
  if current_user = 'authenticated' then
    if new.requester_id is distinct from old.requester_id
       or new.helper_id is distinct from old.helper_id
       or new.ride_id is distinct from old.ride_id
       or new.favor_id is distinct from old.favor_id
       or new.pro_id is distinct from old.pro_id then
      raise exception 'A megállapodás résztvevői nem módosíthatók';
    end if;

    if new.ride_id is not null then
      select kind into v_ride_kind from public.rides where id = new.ride_id;
    end if;

    if new.requester_agreed is distinct from old.requester_agreed
       and v_uid is distinct from old.requester_id then
      raise exception 'Ezt csak a kérő erősítheti meg';
    end if;

    if new.helper_agreed is distinct from old.helper_agreed
       and v_uid is distinct from old.helper_id
       and not (
         -- "Utat keres": a hirdető (kérő) elfogadja a jelentkező sofőrt
         v_ride_kind = 'ask'
         and v_uid = old.requester_id
         and new.helper_agreed = true
         and new.requester_agreed = true
       ) then
      raise exception 'Ezt csak a segítő erősítheti meg';
    end if;

    -- Állapotváltás
    if new.status is distinct from old.status then
      v_ok := case
        when old.status = 'chatting' and new.status = 'agreed' then
          (coalesce(new.requester_agreed, false) and coalesce(new.helper_agreed, false))
          or (old.pro_id is not null and v_uid = old.helper_id)
        when old.status = 'agreed' and new.status = 'started' then
          old.ride_id is not null and v_uid = old.helper_id
        when old.status = 'started' and new.status = 'arrived' then
          old.ride_id is not null and v_uid = old.helper_id
        when old.status in ('agreed', 'started', 'arrived') and new.status = 'completed' then
          v_uid = old.requester_id
        when old.status in ('chatting', 'agreed', 'started', 'arrived') and new.status = 'cancelled' then
          true
        else false
      end;

      if not coalesce(v_ok, false) and not v_is_admin then
        raise exception 'Ez az állapotváltás nem engedélyezett (% → %)', old.status, new.status;
      end if;

      -- Férőhely: megállapodni csak akkor lehet, ha maradt hely
      if new.status = 'agreed' and new.ride_id is not null then
        if public.ride_seats_left(new.ride_id, new.id) <= 0 then
          raise exception 'Ez a fuvar közben betelt, már nincs szabad hely.';
        end if;
      end if;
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
         and v_uid is distinct from old.helper_id
         and not v_is_admin then
        raise exception 'A sofőr élő pozícióját csak a sofőr frissítheti';
      end if;

      if (new.passenger_lat is distinct from old.passenger_lat
          or new.passenger_lng is distinct from old.passenger_lng)
         and v_uid is distinct from old.requester_id
         and not v_is_admin then
        raise exception 'Az utas pozícióját csak az utas frissítheti';
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- 3) Helyek és 'matched' státusz karbantartása (a meglévő függvény bővítése) -----------------
create or replace function public.fn_sync_ride_on_agreement_change()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $_$
declare
  v_ride_id uuid;
  v_kind public.ride_kind;
  v_is_recurring boolean;
  v_init_seats integer;
  v_capacity integer;
  v_accepted_count integer;
  v_now_hhmm text;
  v_time_col text;
begin
  v_ride_id := coalesce(new.ride_id, old.ride_id);
  if v_ride_id is null then
    return coalesce(new, old);
  end if;

  select kind, is_recurring, greatest(coalesce(initial_seats, seats, 1), 1)
  into v_kind, v_is_recurring, v_init_seats
  from public.rides
  where id = v_ride_id;

  if not found then
    return coalesce(new, old);
  end if;

  v_capacity := case when v_kind = 'ask' then 1 else v_init_seats end;

  select count(*)
  into v_accepted_count
  from public.agreements
  where ride_id = v_ride_id
    and status in ('agreed', 'started', 'arrived', 'completed')
    and (not v_is_recurring or created_at::date = current_date);

  update public.rides
  set seats = greatest(0, v_init_seats - v_accepted_count),
      status = case
        when v_is_recurring or status not in ('open', 'matched') then status
        when v_accepted_count >= v_capacity then 'matched'::public.item_status
        else 'open'::public.item_status
      end
  where id = v_ride_id;

  if tg_op = 'UPDATE' and new.status = 'started' and old.status is distinct from 'started' then
    v_now_hhmm := to_char(now() at time zone 'Europe/Budapest', 'HH24:MI');

    update public.rides
    set ride_status = 'started', started_at = now()
    where id = v_ride_id;

    select column_name into v_time_col
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'rides'
      and column_name in ('depart_time', 'departure_time', 'time_text', 'time_label', 'start_time')
    limit 1;

    if v_time_col is not null then
      execute format('update public.rides set %I = $1 where id = $2', v_time_col)
      using v_now_hhmm, v_ride_id;
    end if;
  end if;

  if tg_op = 'UPDATE' and new.status in ('arrived', 'completed') and old.status not in ('arrived', 'completed') then
    update public.rides
    set
      ride_status = case when v_is_recurring then 'open' else 'completed' end,
      completed_at = now(),
      expires_at = case when v_is_recurring then expires_at else now() end
    where id = v_ride_id;
  end if;

  return coalesce(new, old);
end;
$_$;

-- 4) Betelés után a többi egyeztetés lezárása -------------------------------------------------
create or replace function public.close_competing_ride_chats()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_is_recurring boolean;
  r record;
begin
  if new.ride_id is null
     or new.status <> 'agreed'
     or old.status = 'agreed' then
    return new;
  end if;

  select user_id, is_recurring into v_owner, v_is_recurring
  from public.rides where id = new.ride_id;

  if v_owner is null or v_is_recurring then
    return new;
  end if;

  if public.ride_seats_left(new.ride_id, null) > 0 then
    return new;
  end if;

  for r in
    select id from public.agreements
    where ride_id = new.ride_id
      and status = 'chatting'
      and id <> new.id
  loop
    update public.agreements set status = 'cancelled' where id = r.id;
    insert into public.messages (agreement_id, sender_id, body, is_system_event)
    values (r.id, v_owner, 'Ez a fuvar közben betelt, ezért az egyeztetés lezárult.', true);
  end loop;

  return new;
end;
$$;

revoke all on function public.close_competing_ride_chats() from public, anon, authenticated;

drop trigger if exists trg_close_competing_ride_chats on public.agreements;
create trigger trg_close_competing_ride_chats
  after update on public.agreements
  for each row execute function public.close_competing_ride_chats();

-- 5) A már most betelt, nem rendszeres fuvarok átállítása 'matched'-re ----------------------
update public.rides r
set status = 'matched'
where r.status = 'open'
  and not r.is_recurring
  and (
    select count(*) from public.agreements a
    where a.ride_id = r.id and a.status in ('agreed', 'started', 'arrived', 'completed')
  ) >= case when r.kind = 'ask' then 1 else greatest(coalesce(r.initial_seats, r.seats, 1), 1) end;

commit;
