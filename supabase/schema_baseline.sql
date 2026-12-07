--
-- PostgreSQL database dump
--

\restrict NeaXvggV9O5oNJVQxWCIzf1IngdXJbifsddcngrqUWONYLIklfftMtpe4C5M1LB

-- Dumped from database version 17.11
-- Dumped by pg_dump version 19.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: agreement_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.agreement_status AS ENUM (
    'chatting',
    'agreed',
    'started',
    'arrived',
    'completed',
    'disputed',
    'cancelled'
);


--
-- Name: item_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.item_status AS ENUM (
    'open',
    'matched',
    'started',
    'completed',
    'cancelled',
    'expired'
);


--
-- Name: ride_kind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.ride_kind AS ENUM (
    'offer',
    'ask'
);


--
-- Name: delete_my_account(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_my_account() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$ declare v_uid uuid := auth.uid(); begin if v_uid is null then raise exception 'Bejelentkezés szükséges'; end if;    delete from public.push_subscriptions where user_id = v_uid; delete from public.road_alert_votes where user_id = v_uid; delete from public.messages where sender_id = v_uid; delete from public.road_alerts where reporter_id = v_uid; delete from public.pro_endorsements where user_id = v_uid; delete from public.pro_interactions where user_id = v_uid; delete from public.kudos where giver_id = v_uid or receiver_id = v_uid; delete from public.agreements where requester_id = v_uid or helper_id = v_uid; delete from public.rides where user_id = v_uid; delete from public.favors where user_id = v_uid; delete from public.local_pros where owner_id = v_uid; delete from public.profiles where id = v_uid; delete from auth.users where id = v_uid; end; $$;


--
-- Name: fn_sync_pro_endorsement_count(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_sync_pro_endorsement_count() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions'
    AS $$
DECLARE
  target_pro_id UUID;
BEGIN
  target_pro_id := COALESCE(NEW.pro_id, OLD.pro_id);
  UPDATE public.local_pros
  SET endorsement_count = (
    SELECT COUNT(*) FROM public.pro_endorsements WHERE pro_id = target_pro_id
  )
  WHERE id = target_pro_id;
  RETURN COALESCE(NEW, OLD);
END;
$$;


--
-- Name: fn_sync_ride_geography(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_sync_ride_geography() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'extensions'
    AS $$
BEGIN
  IF NEW.origin_lat IS NOT NULL AND NEW.origin_lng IS NOT NULL THEN
    NEW.origin_geom := ST_SetSRID(ST_MakePoint(NEW.origin_lng, NEW.origin_lat), 4326)::geography;
  END IF;
  IF NEW.dest_lat IS NOT NULL AND NEW.dest_lng IS NOT NULL THEN
    NEW.dest_geom := ST_SetSRID(ST_MakePoint(NEW.dest_lng, NEW.dest_lat), 4326)::geography;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: fn_sync_ride_on_agreement_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_sync_ride_on_agreement_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions'
    AS $_$
DECLARE
  v_ride_id UUID;
  v_is_recurring BOOLEAN;
  v_init_seats INTEGER;
  v_accepted_count INTEGER;
  v_now_hhmm TEXT;
  v_time_col TEXT;
BEGIN
  v_ride_id := COALESCE(NEW.ride_id, OLD.ride_id);
  IF v_ride_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT is_recurring, GREATEST(COALESCE(initial_seats, seats, 1), 1)
  INTO v_is_recurring, v_init_seats
  FROM public.rides
  WHERE id = v_ride_id;

  IF NOT FOUND THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT COUNT(*)
  INTO v_accepted_count
  FROM public.agreements
  WHERE ride_id = v_ride_id
    AND status IN ('agreed', 'started', 'arrived', 'completed')
    AND (NOT v_is_recurring OR created_at::date = CURRENT_DATE);

  UPDATE public.rides
  SET seats = GREATEST(0, v_init_seats - v_accepted_count)
  WHERE id = v_ride_id;

  IF TG_OP = 'UPDATE' AND NEW.status = 'started' AND OLD.status IS DISTINCT FROM 'started' THEN
    v_now_hhmm := to_char(now() AT TIME ZONE 'Europe/Budapest', 'HH24:MI');

    UPDATE public.rides
    SET ride_status = 'started', started_at = now()
    WHERE id = v_ride_id;

    -- Automatikusan megkeresi a valódi idő-oszlop nevét a rides táblán
    SELECT column_name INTO v_time_col
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'rides'
      AND column_name IN ('depart_time', 'departure_time', 'time_text', 'time_label', 'start_time')
    LIMIT 1;

    IF v_time_col IS NOT NULL THEN
      EXECUTE format('UPDATE public.rides SET %I = $1 WHERE id = $2', v_time_col)
      USING v_now_hhmm, v_ride_id;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IN ('arrived', 'completed') AND OLD.status NOT IN ('arrived', 'completed') THEN
    UPDATE public.rides
    SET
      ride_status = CASE WHEN v_is_recurring THEN 'open' ELSE 'completed' END,
      completed_at = now(),
      expires_at = CASE WHEN v_is_recurring THEN expires_at ELSE now() END
    WHERE id = v_ride_id;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$_$;


--
-- Name: fn_validate_and_apply_kudos(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_validate_and_apply_kudos() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions'
    AS $$
DECLARE
    v_agr RECORD;
    v_monthly_pair_count INT;
BEGIN
    SELECT * INTO v_agr FROM public.agreements WHERE id = NEW.agreement_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'A megállapodás nem található.';
    END IF;

    -- 1. Csak a segítséget kérő (requester_id) adhat szívecskét a segítőnek (helper_id)
    IF NEW.giver_id <> v_agr.requester_id OR NEW.receiver_id <> v_agr.helper_id THEN
        RAISE EXCEPTION 'Jogosultsági hiba: kizárólag a segítséget kérő fél igazolhatja vissza a 💚 szívecskét.';
    END IF;

    -- 2. Státusz ellenőrzése
    IF v_agr.status IN ('chatting', 'cancelled', 'disputed') THEN
        RAISE EXCEPTION 'A szívecske csak megerősített (Megállapodtunk / Elindultam) interakció után adható.';
    END IF;

    -- 3. Havi pár-limit ellenőrzése (max 2 / naptári hónap ugyanazon két ember között, oda-vissza)
    SELECT COUNT(*) INTO v_monthly_pair_count
    FROM public.kudos
    WHERE date_trunc('month', created_at) = date_trunc('month', NOW())
      AND (
          (giver_id = NEW.giver_id AND receiver_id = NEW.receiver_id) OR
          (giver_id = NEW.receiver_id AND receiver_id = NEW.giver_id)
      );

    IF v_monthly_pair_count >= 2 THEN
        RAISE EXCEPTION 'Havi pár-limit elérve: ugyanazzal a szomszéddal havonta legfeljebb 2 alkalommal adható 💚.';
    END IF;

    -- 4. Típus beállítása és a megfelelő (szétválasztott) számláló növelése
    IF v_agr.ride_id IS NOT NULL THEN
        NEW.kudos_type := 'ride';
        UPDATE public.profiles SET ride_hearts = ride_hearts + 1, updated_at = NOW() WHERE id = NEW.receiver_id;
    ELSE
        NEW.kudos_type := 'favor';
        UPDATE public.profiles SET favor_hearts = favor_hearts + 1, updated_at = NOW() WHERE id = NEW.receiver_id;
    END IF;

    -- Megállapodás lezárása
    UPDATE public.agreements SET status = 'completed', completed_at = NOW() WHERE id = NEW.agreement_id;

    RETURN NEW;
END;
$$;


--
-- Name: get_city_heart_stats(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_city_heart_stats() RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select jsonb_build_object(
    'ride_hearts', coalesce(sum(ride_hearts), 0),
    'favor_hearts', coalesce(sum(favor_hearts), 0),
    'total_hearts', coalesce(sum(ride_hearts + favor_hearts), 0)
  )
  from public.profiles;
$$;


--
-- Name: get_my_invite_code(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_invite_code() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_code text;
begin
  if v_uid is null then
    raise exception 'Bejelentkezés szükséges';
  end if;

  if not public.is_beta_member() then
    return null;
  end if;

  select invite_code into v_code
  from public.profiles
  where id = v_uid;

  return v_code;
end;
$$;


--
-- Name: get_stops_along_route(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_stops_along_route(p_route_wkt text) RETURNS TABLE(stop_id text, stop_name text, pullover_hint text, progress_ratio double precision)
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'extensions'
    AS $$
    WITH route AS (
        SELECT ST_GeogFromText(p_route_wkt) AS geog,
               ST_GeomFromText(p_route_wkt, 4326) AS geom
    )
    SELECT
        s.id AS stop_id,
        s.name AS stop_name,
        s.pullover_hint,
        ST_LineLocatePoint(r.geom, s.geom::geometry) AS progress_ratio
    FROM public.transit_stops s
    CROSS JOIN route r
    WHERE ST_DWithin(r.geog, s.geom, 150)
    ORDER BY progress_ratio ASC;
$$;


--
-- Name: guard_agreement_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_agreement_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  v_is_admin boolean := false;
begin
  if current_user = 'authenticated' then
    select coalesce(is_admin, false) into v_is_admin
    from public.profiles
    where id = auth.uid();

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

    if (new.driver_lat is distinct from old.driver_lat
        or new.driver_lng is distinct from old.driver_lng
        or new.driver_updated_at is distinct from old.driver_updated_at)
       and auth.uid() is distinct from old.helper_id
       and not v_is_admin then
      raise exception 'A sofőr élő pozícióját csak a sofőr frissítheti';
    end if;
  end if;
  return new;
end $$;


--
-- Name: guard_message_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_message_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if old.is_system_event then
    raise exception 'Rendszerüzenet nem módosítható';
  end if;
  if old.deleted_at is not null then
    raise exception 'Törölt üzenet nem módosítható';
  end if;
  new.agreement_id := old.agreement_id;
  new.sender_id := old.sender_id;
  new.is_system_event := old.is_system_event;
  new.created_at := old.created_at;
  if new.deleted_at is not null then
    new.body := 'Üzenet törölve';
  elsif new.body is distinct from old.body then
    new.edited_at := now();
  end if;
  return new;
end;
$$;


--
-- Name: handle_new_auth_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_auth_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions'
    AS $$
BEGIN
    INSERT INTO public.profiles (id, display_name, zone)
    VALUES (
        NEW.id,
        COALESCE(
            NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
            NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''),
            split_part(COALESCE(NEW.email, 'Szomszéd'), '@', 1)
        ),
        COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'zone'), ''), 'Pismány')
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;


--
-- Name: increment_route_search(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.increment_route_search(p_hub_label text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions'
    AS $$
DECLARE
  v_clean TEXT;
BEGIN
  v_clean := trim(COALESCE(p_hub_label, ''));
  IF length(v_clean) < 2 THEN
    RETURN;
  END IF;

  INSERT INTO public.route_search_stats (hub_label, search_count, last_searched_at)
  VALUES (v_clean, 1, now())
  ON CONFLICT (hub_label)
  DO UPDATE SET
    search_count = public.route_search_stats.search_count + 1,
    last_searched_at = now();
END;
$$;


--
-- Name: is_beta_member(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_beta_member() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and (coalesce(beta_approved, false) = true or coalesce(is_admin, false) = true)
      and coalesce(is_suspended, false) = false
  );
$$;


--
-- Name: is_display_name_available(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_display_name_available(p_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select not exists (
    select 1
    from public.profiles
    where lower(trim(display_name)) = lower(trim(coalesce(p_name, '')))
      and id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid)
  );
$$;


--
-- Name: is_valid_radar_zone(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_valid_radar_zone(p_category text, p_zone text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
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


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: rides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rides (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    recurring_id uuid,
    kind public.ride_kind NOT NULL,
    origin_text text NOT NULL,
    origin_geom public.geography(Point,4326) DEFAULT (public.st_setsrid(public.st_makepoint((19.0748)::double precision, (47.6701)::double precision), 4326))::public.geography NOT NULL,
    dest_text text NOT NULL,
    dest_geom public.geography(Point,4326) DEFAULT (public.st_setsrid(public.st_makepoint((19.0462)::double precision, (47.6948)::double precision), 4326))::public.geography NOT NULL,
    route_line public.geography(LineString,4326),
    departure_at timestamp with time zone NOT NULL,
    seats integer DEFAULT 1 NOT NULL,
    note text,
    is_confirmed_today boolean DEFAULT false NOT NULL,
    status public.item_status DEFAULT 'open'::public.item_status NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    origin_lat double precision,
    origin_lng double precision,
    dest_lat double precision,
    dest_lng double precision,
    schedule_label text,
    initial_seats integer,
    ride_status text DEFAULT 'open'::text NOT NULL,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    is_recurring boolean DEFAULT false NOT NULL,
    car_info text,
    push_sent_at timestamp with time zone,
    CONSTRAINT rides_ride_status_check CHECK ((ride_status = ANY (ARRAY['open'::text, 'started'::text, 'completed'::text]))),
    CONSTRAINT rides_seats_check CHECK ((seats >= 0))
);


--
-- Name: match_rides_along_corridor(double precision, double precision, double precision, double precision, double precision); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.match_rides_along_corridor(p_pickup_lng double precision, p_pickup_lat double precision, p_dropoff_lng double precision, p_dropoff_lat double precision, p_radius_m double precision DEFAULT 200) RETURNS SETOF public.rides
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'extensions'
    AS $$
    WITH pts AS (
        SELECT
            ST_SetSRID(ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326)::geography AS pickup_geog,
            ST_SetSRID(ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326) AS pickup_geom,
            ST_SetSRID(ST_MakePoint(p_dropoff_lng, p_dropoff_lat), 4326)::geography AS dropoff_geog,
            ST_SetSRID(ST_MakePoint(p_dropoff_lng, p_dropoff_lat), 4326) AS dropoff_geom
    )
    SELECT r.*
    FROM public.rides r
    CROSS JOIN pts
    WHERE r.status = 'open'
      AND r.expires_at > NOW()
      AND r.route_line IS NOT NULL
      AND ST_DWithin(r.route_line, pts.pickup_geog, p_radius_m)
      AND ST_DWithin(r.route_line, pts.dropoff_geog, p_radius_m)
      AND ST_LineLocatePoint(r.route_line::geometry, pts.pickup_geom) <
          ST_LineLocatePoint(r.route_line::geometry, pts.dropoff_geom)
    ORDER BY r.departure_at ASC;
$$;


--
-- Name: protect_pro_columns(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_pro_columns() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'extensions'
    AS $$ begin if current_user = 'authenticated' then if tg_op = 'INSERT' then new.endorsement_count := 0; else new.endorsement_count := old.endorsement_count; end if; end if; return new; end $$;


--
-- Name: protect_profile_columns(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_profile_columns() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: redeem_beta_invite(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.redeem_beta_invite(p_code text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: review_pro_claim(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.review_pro_claim(p_request_id uuid, p_approve boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_req record;
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and is_admin = true
  ) then
    raise exception 'Csak admin hagyhatja jóvá az igénylést';
  end if;

  select * into v_req
  from public.pro_claim_requests
  where id = p_request_id and status = 'pending'
  for update;

  if not found then
    raise exception 'Az igénylés nem található vagy már elbírálták';
  end if;

  if p_approve then
    update public.local_pros
       set owner_id = v_req.claimant_id
     where id = v_req.pro_id
       and owner_id is null;

    update public.pro_claim_requests
       set status = 'approved',
           reviewed_at = now(),
           reviewed_by = auth.uid()
     where id = p_request_id;

    update public.pro_claim_requests
       set status = 'rejected',
           reviewed_at = now(),
           reviewed_by = auth.uid()
     where pro_id = v_req.pro_id
       and id <> p_request_id
       and status = 'pending';
  else
    update public.pro_claim_requests
       set status = 'rejected',
           reviewed_at = now(),
           reviewed_by = auth.uid()
     where id = p_request_id;
  end if;
end;
$$;


--
-- Name: submit_city_alert(text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_city_alert(p_category text, p_zone text, p_status_level text, p_message text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: sync_pro_endorsement_count(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_pro_endorsement_count() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions'
    AS $$ declare target_id uuid := coalesce(new.pro_id, old.pro_id); begin update public.local_pros lp set endorsement_count = (select count(*) from public.pro_endorsements e where e.pro_id = lp.id) where lp.id = target_id; return null; end $$;


--
-- Name: sync_profile_hearts_on_kudos(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_profile_hearts_on_kudos() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions'
    AS $$ begin update public.profiles p set ride_hearts = ( select count(*) from public.kudos k where k.receiver_id = p.id and k.kudos_type = 'ride' ), favor_hearts = ( select count(*) from public.kudos k where k.receiver_id = p.id and k.kudos_type = 'favor' ) where p.id = new.receiver_id;    update public.agreements set status = 'completed' where id = new.agreement_id and status <> 'completed';    return new; end $$;


--
-- Name: validate_beta_invite(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_beta_invite(p_code text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_code text := upper(trim(coalesce(p_code, '')));
  v_inviter record;
  v_member_used integer := 0;
  v_headers jsonb;
  v_raw_ip text;
  v_ip_hash text;
  v_recent_attempts integer := 0;
begin
  v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  v_raw_ip := trim(
    split_part(
      coalesce(v_headers->>'cf-connecting-ip', v_headers->>'x-forwarded-for', 'unknown'),
      ',',
      1
    )
  );
  v_ip_hash := md5(coalesce(nullif(v_raw_ip, ''), 'unknown'));

  delete from public.beta_invite_attempts
  where attempted_at < now() - interval '15 minutes';

  select count(*) into v_recent_attempts
  from public.beta_invite_attempts
  where ip_hash = v_ip_hash
    and attempted_at > now() - interval '15 minutes';

  if v_recent_attempts >= 12 then
    return false;
  end if;

  insert into public.beta_invite_attempts (ip_hash) values (v_ip_hash);

  if length(v_code) < 3 then
    return false;
  end if;

  if exists (
    select 1
    from public.beta_invite_codes
    where code = v_code
      and is_active = true
      and used_count < max_uses
  ) then
    return true;
  end if;

  select id, is_admin into v_inviter
  from public.profiles
  where upper(invite_code) = v_code
    and (beta_approved = true or is_admin = true)
  limit 1;

  if not found then
    return false;
  end if;

  if coalesce(v_inviter.is_admin, false) then
    return true;
  end if;

  select count(*) into v_member_used
  from public.profiles
  where invited_by = v_inviter.id;

  return v_member_used < 10;
end;
$$;


--
-- Name: vote_city_alert(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.vote_city_alert(p_alert_id uuid, p_vote text, p_note text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: agreements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agreements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ride_id uuid,
    favor_id uuid,
    requester_id uuid NOT NULL,
    helper_id uuid,
    pickup_stop_name text,
    status public.agreement_status DEFAULT 'chatting'::public.agreement_status NOT NULL,
    started_at timestamp with time zone,
    arrived_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    pro_id uuid,
    requester_agreed boolean DEFAULT false NOT NULL,
    helper_agreed boolean DEFAULT false NOT NULL,
    driver_lat double precision,
    driver_lng double precision,
    driver_updated_at timestamp with time zone,
    passenger_lat double precision,
    passenger_lng double precision,
    CONSTRAINT chk_distinct_parties CHECK ((requester_id <> helper_id))
);

ALTER TABLE ONLY public.agreements REPLICA IDENTITY FULL;


--
-- Name: beta_invite_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.beta_invite_attempts (
    id bigint NOT NULL,
    ip_hash text NOT NULL,
    attempted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: beta_invite_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.beta_invite_attempts ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.beta_invite_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: beta_invite_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.beta_invite_codes (
    code text NOT NULL,
    label text,
    max_uses integer DEFAULT 1 NOT NULL,
    used_count integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT beta_invite_codes_max_uses_check CHECK ((max_uses > 0)),
    CONSTRAINT beta_invite_codes_used_count_check CHECK ((used_count >= 0))
);


--
-- Name: favors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.favors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title text NOT NULL,
    description text,
    zone text DEFAULT 'Pismány'::text NOT NULL,
    min_favor_hearts integer DEFAULT 0 NOT NULL,
    status public.item_status DEFAULT 'open'::public.item_status NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '48:00:00'::interval) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT favors_min_favor_hearts_check CHECK (((min_favor_hearts >= 0) AND (min_favor_hearts <= 20))),
    CONSTRAINT favors_title_check CHECK (((char_length(TRIM(BOTH FROM title)) >= 4) AND (char_length(TRIM(BOTH FROM title)) <= 120)))
);


--
-- Name: kudos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kudos (
    agreement_id uuid NOT NULL,
    giver_id uuid NOT NULL,
    receiver_id uuid NOT NULL,
    kudos_type text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_kudos_no_self CHECK ((giver_id <> receiver_id)),
    CONSTRAINT kudos_kudos_type_check CHECK ((kudos_type = ANY (ARRAY['ride'::text, 'favor'::text])))
);


--
-- Name: local_pros; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.local_pros (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid,
    business_name text NOT NULL,
    category text NOT NULL,
    specialty text NOT NULL,
    tax_number text,
    phone text NOT NULL,
    active_zone_today text,
    endorsement_count integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    profession_name text,
    base_zone text DEFAULT 'Belváros'::text,
    description text,
    bio text,
    experience_years integer,
    address_text text,
    lat double precision,
    lng double precision,
    live_lat double precision,
    live_lng double precision,
    live_until timestamp with time zone,
    CONSTRAINT local_pros_category_check CHECK ((category = ANY (ARRAY['otthon'::text, 'szepseg_egeszseg'::text, 'auto_muhely'::text, 'kezmuves_gasztro'::text, 'mozgas_oktatas'::text]))),
    CONSTRAINT local_pros_tax_number_check CHECK ((tax_number ~ '^[0-9]{8}-[1-5]-[0-9]{2}$'::text))
);


--
-- Name: messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agreement_id uuid NOT NULL,
    sender_id uuid NOT NULL,
    body text NOT NULL,
    is_system_event boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    edited_at timestamp with time zone,
    deleted_at timestamp with time zone,
    CONSTRAINT messages_body_check CHECK (((char_length(TRIM(BOTH FROM body)) >= 1) AND (char_length(TRIM(BOTH FROM body)) <= 1000)))
);

ALTER TABLE ONLY public.messages REPLICA IDENTITY FULL;


--
-- Name: pro_claim_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pro_claim_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    pro_id uuid NOT NULL,
    claimant_id uuid NOT NULL,
    contact_phone text NOT NULL,
    verification_note text,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    reviewed_by uuid,
    CONSTRAINT pro_claim_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: pro_endorsements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pro_endorsements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    pro_id uuid NOT NULL,
    user_id uuid NOT NULL,
    comment text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    tags text[] DEFAULT '{}'::text[]
);


--
-- Name: pro_interactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pro_interactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    pro_id uuid NOT NULL,
    user_id uuid NOT NULL,
    interaction_type text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pro_interactions_interaction_type_check CHECK ((interaction_type = ANY (ARRAY['call'::text, 'message'::text])))
);


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    display_name text NOT NULL,
    zone text DEFAULT 'Pismány'::text NOT NULL,
    is_adult_confirmed boolean DEFAULT true NOT NULL,
    invited_by uuid,
    invite_code text DEFAULT upper(substr(replace((gen_random_uuid())::text, '-'::text, ''::text), 1, 6)) NOT NULL,
    is_gps_local_verified boolean DEFAULT false NOT NULL,
    telegram_chat_id bigint,
    telegram_username text,
    phone_verified boolean DEFAULT false NOT NULL,
    ride_hearts integer DEFAULT 0 NOT NULL,
    favor_hearts integer DEFAULT 0 NOT NULL,
    strike_count integer DEFAULT 0 NOT NULL,
    is_suspended boolean GENERATED ALWAYS AS ((strike_count >= 2)) STORED,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    car_info text,
    bio text,
    is_admin boolean DEFAULT false NOT NULL,
    avatar_url text,
    beta_approved boolean DEFAULT false NOT NULL,
    hidden_agreement_ids text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT profiles_display_name_check CHECK (((char_length(TRIM(BOTH FROM display_name)) >= 2) AND (char_length(TRIM(BOTH FROM display_name)) <= 50))),
    CONSTRAINT profiles_favor_hearts_check CHECK ((favor_hearts >= 0)),
    CONSTRAINT profiles_is_adult_confirmed_check CHECK ((is_adult_confirmed = true)),
    CONSTRAINT profiles_ride_hearts_check CHECK ((ride_hearts >= 0)),
    CONSTRAINT profiles_strike_count_check CHECK ((strike_count >= 0))
);


--
-- Name: push_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.push_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    categories text[] DEFAULT ARRAY['traffic'::text, 'transit'::text, 'utility'::text, 'local'::text] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: recurring_schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recurring_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    driver_id uuid NOT NULL,
    origin_text text NOT NULL,
    origin_geom public.geography(Point,4326) DEFAULT (public.st_setsrid(public.st_makepoint((19.0462)::double precision, (47.6948)::double precision), 4326))::public.geography NOT NULL,
    dest_text text NOT NULL,
    dest_geom public.geography(Point,4326) DEFAULT (public.st_setsrid(public.st_makepoint((19.0738)::double precision, (47.6602)::double precision), 4326))::public.geography NOT NULL,
    route_line public.geography(LineString,4326),
    departure_time time without time zone NOT NULL,
    days_of_week integer[] DEFAULT '{1,2,3,4,5}'::integer[] NOT NULL,
    seats integer DEFAULT 3 NOT NULL,
    note text,
    is_active boolean DEFAULT true NOT NULL,
    confirmed_for_date date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT recurring_schedules_seats_check CHECK (((seats >= 1) AND (seats <= 6)))
);


--
-- Name: reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agreement_id uuid NOT NULL,
    reporter_id uuid NOT NULL,
    reported_user_id uuid NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reports_reason_check CHECK (((char_length(TRIM(BOTH FROM reason)) >= 5) AND (char_length(TRIM(BOTH FROM reason)) <= 500)))
);


--
-- Name: road_alert_votes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.road_alert_votes (
    alert_id uuid NOT NULL,
    user_id uuid NOT NULL,
    vote text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT road_alert_votes_vote_check CHECK ((vote = ANY (ARRAY['confirm'::text, 'clear'::text])))
);


--
-- Name: road_alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.road_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    reporter_id uuid NOT NULL,
    status_level text NOT NULL,
    message text NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '02:00:00'::interval) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    category text DEFAULT 'traffic'::text NOT NULL,
    zone text DEFAULT '11-es út'::text NOT NULL,
    confirm_count integer DEFAULT 1 NOT NULL,
    clear_count integer DEFAULT 0 NOT NULL,
    updates jsonb DEFAULT '[]'::jsonb NOT NULL,
    last_confirmed_at timestamp with time zone DEFAULT now() NOT NULL,
    push_sent_at timestamp with time zone,
    CONSTRAINT road_alerts_message_check CHECK (((char_length(TRIM(BOTH FROM message)) >= 5) AND (char_length(TRIM(BOTH FROM message)) <= 160))),
    CONSTRAINT road_alerts_status_level_check CHECK ((status_level = ANY (ARRAY['ok'::text, 'warn'::text, 'danger'::text])))
);


--
-- Name: route_search_stats; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.route_search_stats (
    hub_label text NOT NULL,
    search_count integer DEFAULT 1 NOT NULL,
    last_searched_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: transit_stops; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.transit_stops (
    id text NOT NULL,
    name text NOT NULL,
    corridor text NOT NULL,
    stop_order integer NOT NULL,
    geom public.geography(Point,4326) NOT NULL,
    pullover_hint text NOT NULL
);


--
-- Name: agreements agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT agreements_pkey PRIMARY KEY (id);


--
-- Name: beta_invite_attempts beta_invite_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.beta_invite_attempts
    ADD CONSTRAINT beta_invite_attempts_pkey PRIMARY KEY (id);


--
-- Name: beta_invite_codes beta_invite_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.beta_invite_codes
    ADD CONSTRAINT beta_invite_codes_pkey PRIMARY KEY (code);


--
-- Name: favors favors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favors
    ADD CONSTRAINT favors_pkey PRIMARY KEY (id);


--
-- Name: kudos kudos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kudos
    ADD CONSTRAINT kudos_pkey PRIMARY KEY (agreement_id);


--
-- Name: local_pros local_pros_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.local_pros
    ADD CONSTRAINT local_pros_pkey PRIMARY KEY (id);


--
-- Name: messages messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);


--
-- Name: pro_claim_requests pro_claim_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pro_claim_requests
    ADD CONSTRAINT pro_claim_requests_pkey PRIMARY KEY (id);


--
-- Name: pro_endorsements pro_endorsements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pro_endorsements
    ADD CONSTRAINT pro_endorsements_pkey PRIMARY KEY (id);


--
-- Name: pro_endorsements pro_endorsements_pro_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pro_endorsements
    ADD CONSTRAINT pro_endorsements_pro_id_user_id_key UNIQUE (pro_id, user_id);


--
-- Name: pro_interactions pro_interactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pro_interactions
    ADD CONSTRAINT pro_interactions_pkey PRIMARY KEY (id);


--
-- Name: pro_interactions pro_interactions_pro_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pro_interactions
    ADD CONSTRAINT pro_interactions_pro_id_user_id_key UNIQUE (pro_id, user_id);


--
-- Name: profiles profiles_invite_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_invite_code_key UNIQUE (invite_code);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_telegram_chat_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_telegram_chat_id_key UNIQUE (telegram_chat_id);


--
-- Name: push_subscriptions push_subscriptions_endpoint_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint);


--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: recurring_schedules recurring_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_schedules
    ADD CONSTRAINT recurring_schedules_pkey PRIMARY KEY (id);


--
-- Name: reports reports_agreement_id_reporter_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_agreement_id_reporter_id_key UNIQUE (agreement_id, reporter_id);


--
-- Name: reports reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_pkey PRIMARY KEY (id);


--
-- Name: rides rides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rides
    ADD CONSTRAINT rides_pkey PRIMARY KEY (id);


--
-- Name: road_alert_votes road_alert_votes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.road_alert_votes
    ADD CONSTRAINT road_alert_votes_pkey PRIMARY KEY (alert_id, user_id);


--
-- Name: road_alerts road_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.road_alerts
    ADD CONSTRAINT road_alerts_pkey PRIMARY KEY (id);


--
-- Name: route_search_stats route_search_stats_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.route_search_stats
    ADD CONSTRAINT route_search_stats_pkey PRIMARY KEY (hub_label);


--
-- Name: transit_stops transit_stops_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transit_stops
    ADD CONSTRAINT transit_stops_pkey PRIMARY KEY (id);


--
-- Name: idx_agreements_parties; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agreements_parties ON public.agreements USING btree (requester_id, helper_id);


--
-- Name: idx_beta_invite_attempts_ip_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_beta_invite_attempts_ip_time ON public.beta_invite_attempts USING btree (ip_hash, attempted_at DESC);


--
-- Name: idx_favors_status_expires; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_favors_status_expires ON public.favors USING btree (status, expires_at);


--
-- Name: idx_kudos_pair_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_kudos_pair_month ON public.kudos USING btree (giver_id, receiver_id, created_at);


--
-- Name: idx_kudos_unique_agreement_giver; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_kudos_unique_agreement_giver ON public.kudos USING btree (agreement_id, giver_id);


--
-- Name: idx_messages_agreement_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messages_agreement_created ON public.messages USING btree (agreement_id, created_at);


--
-- Name: idx_recurring_route_line; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_recurring_route_line ON public.recurring_schedules USING gist (route_line);


--
-- Name: idx_rides_dest_geom; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_rides_dest_geom ON public.rides USING gist (dest_geom);


--
-- Name: idx_rides_origin_geom; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_rides_origin_geom ON public.rides USING gist (origin_geom);


--
-- Name: idx_rides_route_line; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_rides_route_line ON public.rides USING gist (route_line);


--
-- Name: idx_rides_status_departure; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_rides_status_departure ON public.rides USING btree (status, departure_at);


--
-- Name: idx_transit_stops_geom; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_transit_stops_geom ON public.transit_stops USING gist (geom);


--
-- Name: profiles_display_name_unique_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX profiles_display_name_unique_idx ON public.profiles USING btree (lower(TRIM(BOTH FROM display_name))) WHERE ((display_name IS NOT NULL) AND (TRIM(BOTH FROM display_name) <> ''::text));


--
-- Name: agreements trg_guard_agreement_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_guard_agreement_update BEFORE UPDATE ON public.agreements FOR EACH ROW EXECUTE FUNCTION public.guard_agreement_update();


--
-- Name: messages trg_guard_message_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_guard_message_update BEFORE UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.guard_message_update();


--
-- Name: local_pros trg_protect_pro_columns; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_protect_pro_columns BEFORE INSERT OR UPDATE ON public.local_pros FOR EACH ROW EXECUTE FUNCTION public.protect_pro_columns();


--
-- Name: profiles trg_protect_profile_columns; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_protect_profile_columns BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_profile_columns();


--
-- Name: pro_endorsements trg_sync_pro_endorsement_count; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_sync_pro_endorsement_count AFTER INSERT OR DELETE ON public.pro_endorsements FOR EACH ROW EXECUTE FUNCTION public.sync_pro_endorsement_count();


--
-- Name: kudos trg_sync_profile_hearts_on_kudos; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_sync_profile_hearts_on_kudos AFTER INSERT ON public.kudos FOR EACH ROW EXECUTE FUNCTION public.sync_profile_hearts_on_kudos();


--
-- Name: rides trg_sync_ride_geography; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_sync_ride_geography BEFORE INSERT OR UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.fn_sync_ride_geography();


--
-- Name: agreements trg_sync_ride_on_agreement_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_sync_ride_on_agreement_change AFTER INSERT OR DELETE OR UPDATE ON public.agreements FOR EACH ROW EXECUTE FUNCTION public.fn_sync_ride_on_agreement_change();


--
-- Name: kudos trg_validate_and_apply_kudos; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_validate_and_apply_kudos BEFORE INSERT ON public.kudos FOR EACH ROW EXECUTE FUNCTION public.fn_validate_and_apply_kudos();


--
-- Name: agreements agreements_favor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT agreements_favor_id_fkey FOREIGN KEY (favor_id) REFERENCES public.favors(id) ON DELETE CASCADE;


--
-- Name: agreements agreements_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT agreements_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: agreements agreements_pro_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT agreements_pro_id_fkey FOREIGN KEY (pro_id) REFERENCES public.local_pros(id) ON DELETE CASCADE;


--
-- Name: agreements agreements_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT agreements_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: agreements agreements_ride_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT agreements_ride_id_fkey FOREIGN KEY (ride_id) REFERENCES public.rides(id) ON DELETE CASCADE;


--
-- Name: beta_invite_codes beta_invite_codes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.beta_invite_codes
    ADD CONSTRAINT beta_invite_codes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: favors favors_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favors
    ADD CONSTRAINT favors_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: kudos kudos_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kudos
    ADD CONSTRAINT kudos_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.agreements(id) ON DELETE CASCADE;


--
-- Name: kudos kudos_giver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kudos
    ADD CONSTRAINT kudos_giver_id_fkey FOREIGN KEY (giver_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: kudos kudos_receiver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kudos
    ADD CONSTRAINT kudos_receiver_id_fkey FOREIGN KEY (receiver_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: local_pros local_pros_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.local_pros
    ADD CONSTRAINT local_pros_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: messages messages_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.agreements(id) ON DELETE CASCADE;


--
-- Name: messages messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: pro_claim_requests pro_claim_requests_claimant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pro_claim_requests
    ADD CONSTRAINT pro_claim_requests_claimant_id_fkey FOREIGN KEY (claimant_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: pro_claim_requests pro_claim_requests_pro_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pro_claim_requests
    ADD CONSTRAINT pro_claim_requests_pro_id_fkey FOREIGN KEY (pro_id) REFERENCES public.local_pros(id) ON DELETE CASCADE;


--
-- Name: pro_claim_requests pro_claim_requests_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pro_claim_requests
    ADD CONSTRAINT pro_claim_requests_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id);


--
-- Name: pro_endorsements pro_endorsements_pro_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pro_endorsements
    ADD CONSTRAINT pro_endorsements_pro_id_fkey FOREIGN KEY (pro_id) REFERENCES public.local_pros(id) ON DELETE CASCADE;


--
-- Name: pro_endorsements pro_endorsements_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pro_endorsements
    ADD CONSTRAINT pro_endorsements_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: pro_interactions pro_interactions_pro_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pro_interactions
    ADD CONSTRAINT pro_interactions_pro_id_fkey FOREIGN KEY (pro_id) REFERENCES public.local_pros(id) ON DELETE CASCADE;


--
-- Name: pro_interactions pro_interactions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pro_interactions
    ADD CONSTRAINT pro_interactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: push_subscriptions push_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: recurring_schedules recurring_schedules_driver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_schedules
    ADD CONSTRAINT recurring_schedules_driver_id_fkey FOREIGN KEY (driver_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: reports reports_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.agreements(id) ON DELETE CASCADE;


--
-- Name: reports reports_reported_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_reported_user_id_fkey FOREIGN KEY (reported_user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: reports reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: rides rides_recurring_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rides
    ADD CONSTRAINT rides_recurring_id_fkey FOREIGN KEY (recurring_id) REFERENCES public.recurring_schedules(id) ON DELETE SET NULL;


--
-- Name: rides rides_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rides
    ADD CONSTRAINT rides_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: road_alert_votes road_alert_votes_alert_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.road_alert_votes
    ADD CONSTRAINT road_alert_votes_alert_id_fkey FOREIGN KEY (alert_id) REFERENCES public.road_alerts(id) ON DELETE CASCADE;


--
-- Name: road_alert_votes road_alert_votes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.road_alert_votes
    ADD CONSTRAINT road_alert_votes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: road_alerts road_alerts_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.road_alerts
    ADD CONSTRAINT road_alerts_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: favors Active users can insert favors; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Active users can insert favors" ON public.favors FOR INSERT TO authenticated WITH CHECK (((auth.uid() = user_id) AND (EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND (p.is_suspended = false))))));


--
-- Name: rides Active users can insert rides; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Active users can insert rides" ON public.rides FOR INSERT TO authenticated WITH CHECK (((auth.uid() = user_id) AND (EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND (p.is_suspended = false))))));


--
-- Name: messages Agreement parties can read messages; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Agreement parties can read messages" ON public.messages FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.agreements a
  WHERE ((a.id = messages.agreement_id) AND ((a.requester_id = auth.uid()) OR (a.helper_id = auth.uid()))))));


--
-- Name: messages Agreement parties can send messages; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Agreement parties can send messages" ON public.messages FOR INSERT TO authenticated WITH CHECK (((sender_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.agreements a
  WHERE ((a.id = messages.agreement_id) AND ((a.requester_id = auth.uid()) OR (a.helper_id = auth.uid())))))));


--
-- Name: kudos Anyone can read kudos; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Anyone can read kudos" ON public.kudos FOR SELECT USING (true);


--
-- Name: pro_endorsements Anyone can read pro endorsements; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Anyone can read pro endorsements" ON public.pro_endorsements FOR SELECT USING (true);


--
-- Name: route_search_stats Anyone can read route_search_stats; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Anyone can read route_search_stats" ON public.route_search_stats FOR SELECT USING (true);


--
-- Name: kudos Authenticated users can insert valid kudos; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authenticated users can insert valid kudos" ON public.kudos FOR INSERT TO authenticated WITH CHECK (((giver_id = auth.uid()) AND (giver_id <> receiver_id) AND (EXISTS ( SELECT 1
   FROM public.agreements a
  WHERE ((a.id = kudos.agreement_id) AND (((a.requester_id = kudos.giver_id) AND (a.helper_id = kudos.receiver_id)) OR ((a.helper_id = kudos.giver_id) AND (a.requester_id = kudos.receiver_id))))))));


--
-- Name: agreements Beta members can create valid agreements; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Beta members can create valid agreements" ON public.agreements FOR INSERT TO authenticated WITH CHECK ((public.is_beta_member() AND ((auth.uid() = requester_id) OR (auth.uid() = helper_id)) AND (COALESCE(requester_id, '00000000-0000-0000-0000-000000000000'::uuid) <> COALESCE(helper_id, '00000000-0000-0000-0000-000000000000'::uuid)) AND (status = 'chatting'::public.agreement_status) AND (COALESCE(requester_agreed, false) = false) AND (COALESCE(helper_agreed, false) = false) AND (completed_at IS NULL) AND (EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND (COALESCE(p.is_suspended, false) = false)))) AND ((favor_id IS NULL) OR (EXISTS ( SELECT 1
   FROM (public.favors f
     JOIN public.profiles req ON ((req.id = agreements.requester_id)))
  WHERE ((f.id = agreements.favor_id) AND (COALESCE(req.favor_hearts, 0) >= COALESCE(f.min_favor_hearts, 0))))))));


--
-- Name: road_alerts Beta members can insert valid road alerts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Beta members can insert valid road alerts" ON public.road_alerts FOR INSERT TO authenticated WITH CHECK (((auth.uid() = reporter_id) AND public.is_beta_member() AND public.is_valid_radar_zone(category, zone) AND (confirm_count = 1) AND (clear_count = 0) AND (push_sent_at IS NULL) AND ((char_length(COALESCE(message, ''::text)) >= 4) AND (char_length(COALESCE(message, ''::text)) <= 220))));


--
-- Name: road_alert_votes Beta members can read alert votes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Beta members can read alert votes" ON public.road_alert_votes FOR SELECT TO authenticated USING (public.is_beta_member());


--
-- Name: pro_claim_requests Claimants can create pending claims; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Claimants can create pending claims" ON public.pro_claim_requests FOR INSERT TO authenticated WITH CHECK (((claimant_id = auth.uid()) AND (status = 'pending'::text) AND (EXISTS ( SELECT 1
   FROM public.local_pros lp
  WHERE ((lp.id = pro_claim_requests.pro_id) AND (lp.owner_id IS NULL))))));


--
-- Name: favors Favors viewable by beta members; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Favors viewable by beta members" ON public.favors FOR SELECT TO authenticated USING (public.is_beta_member());


--
-- Name: kudos Kudos viewable by authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Kudos viewable by authenticated" ON public.kudos FOR SELECT TO authenticated USING (true);


--
-- Name: local_pros Local pros viewable by beta members; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Local pros viewable by beta members" ON public.local_pros FOR SELECT TO authenticated USING (public.is_beta_member());


--
-- Name: kudos Only requester can insert kudos; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Only requester can insert kudos" ON public.kudos FOR INSERT TO authenticated WITH CHECK ((giver_id = auth.uid()));


--
-- Name: agreements Parties can update own agreements; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Parties can update own agreements" ON public.agreements FOR UPDATE TO authenticated USING (((auth.uid() = requester_id) OR (auth.uid() = helper_id)));


--
-- Name: agreements Parties can view own agreements; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Parties can view own agreements" ON public.agreements FOR SELECT TO authenticated USING (((auth.uid() = requester_id) OR (auth.uid() = helper_id)));


--
-- Name: profiles Profiles viewable by self or beta members; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Profiles viewable by self or beta members" ON public.profiles FOR SELECT TO authenticated USING (((auth.uid() = id) OR public.is_beta_member()));


--
-- Name: rides Rides viewable by beta members; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Rides viewable by beta members" ON public.rides FOR SELECT TO authenticated USING (public.is_beta_member());


--
-- Name: road_alerts Road alerts viewable by beta members; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Road alerts viewable by beta members" ON public.road_alerts FOR SELECT TO authenticated USING (((expires_at > now()) AND public.is_beta_member()));


--
-- Name: messages Sender can edit or soft-delete own messages; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Sender can edit or soft-delete own messages" ON public.messages FOR UPDATE USING (((sender_id = auth.uid()) AND (COALESCE(is_system_event, false) = false) AND (EXISTS ( SELECT 1
   FROM public.agreements a
  WHERE ((a.id = messages.agreement_id) AND ((a.requester_id = auth.uid()) OR (a.helper_id = auth.uid()))))))) WITH CHECK (((sender_id = auth.uid()) AND (COALESCE(is_system_event, false) = false) AND (EXISTS ( SELECT 1
   FROM public.agreements a
  WHERE ((a.id = messages.agreement_id) AND ((a.requester_id = auth.uid()) OR (a.helper_id = auth.uid())))))));


--
-- Name: transit_stops Stops viewable by everyone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Stops viewable by everyone" ON public.transit_stops FOR SELECT USING (true);


--
-- Name: pro_claim_requests Users and admins can read claims; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users and admins can read claims" ON public.pro_claim_requests FOR SELECT TO authenticated USING (((claimant_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND (p.is_admin = true))))));


--
-- Name: favors Users can delete own favors; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own favors" ON public.favors FOR DELETE TO authenticated USING ((auth.uid() = user_id));


--
-- Name: rides Users can delete own rides; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own rides" ON public.rides FOR DELETE TO authenticated USING ((auth.uid() = user_id));


--
-- Name: road_alerts Users can delete own road alerts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own road alerts" ON public.road_alerts FOR DELETE TO authenticated USING ((auth.uid() = reporter_id));


--
-- Name: reports Users can file reports; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can file reports" ON public.reports FOR INSERT TO authenticated WITH CHECK ((reporter_id = auth.uid()));


--
-- Name: pro_interactions Users can insert own pro interactions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own pro interactions" ON public.pro_interactions FOR INSERT TO authenticated WITH CHECK ((auth.uid() = user_id));


--
-- Name: profiles Users can insert own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT TO authenticated WITH CHECK ((auth.uid() = id));


--
-- Name: pro_endorsements Users can insert valid pro endorsement; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert valid pro endorsement" ON public.pro_endorsements FOR INSERT TO authenticated WITH CHECK (((auth.uid() = user_id) AND (NOT (EXISTS ( SELECT 1
   FROM public.local_pros lp
  WHERE ((lp.id = pro_endorsements.pro_id) AND (lp.owner_id = auth.uid()))))) AND ((EXISTS ( SELECT 1
   FROM public.agreements ag
  WHERE ((ag.pro_id = pro_endorsements.pro_id) AND (ag.requester_id = auth.uid()) AND (ag.status = 'completed'::public.agreement_status)))) OR (EXISTS ( SELECT 1
   FROM (public.pro_interactions pi
     JOIN public.local_pros lp ON ((lp.id = pi.pro_id)))
  WHERE ((pi.pro_id = pro_endorsements.pro_id) AND (pi.user_id = auth.uid()) AND (pi.created_at <= (now() - '24:00:00'::interval)) AND ((pi.interaction_type = 'call'::text) OR (lp.owner_id IS NULL))))))));


--
-- Name: reports Users can read own reports; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can read own reports" ON public.reports FOR SELECT TO authenticated USING ((reporter_id = auth.uid()));


--
-- Name: agreements Users can update own agreements; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own agreements" ON public.agreements FOR UPDATE TO authenticated USING (((auth.uid() = requester_id) OR (auth.uid() = helper_id)));


--
-- Name: favors Users can update own favors; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own favors" ON public.favors FOR UPDATE TO authenticated USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));


--
-- Name: profiles Users can update own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE TO authenticated USING ((auth.uid() = id));


--
-- Name: rides Users can update own rides; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own rides" ON public.rides FOR UPDATE TO authenticated USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));


--
-- Name: agreements Users can view own agreements; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own agreements" ON public.agreements FOR SELECT TO authenticated USING (((auth.uid() = requester_id) OR (auth.uid() = helper_id)));


--
-- Name: pro_interactions Users can view own pro interactions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own pro interactions" ON public.pro_interactions FOR SELECT TO authenticated USING ((auth.uid() = user_id));


--
-- Name: agreements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agreements ENABLE ROW LEVEL SECURITY;

--
-- Name: beta_invite_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.beta_invite_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: beta_invite_codes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.beta_invite_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: favors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.favors ENABLE ROW LEVEL SECURITY;

--
-- Name: kudos; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.kudos ENABLE ROW LEVEL SECURITY;

--
-- Name: local_pros; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.local_pros ENABLE ROW LEVEL SECURITY;

--
-- Name: local_pros local_pros_auth_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY local_pros_auth_insert ON public.local_pros FOR INSERT TO authenticated WITH CHECK (((owner_id IS NULL) OR (auth.uid() = owner_id)));


--
-- Name: local_pros local_pros_owner_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY local_pros_owner_delete ON public.local_pros FOR DELETE TO authenticated USING ((auth.uid() = owner_id));


--
-- Name: local_pros local_pros_owner_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY local_pros_owner_update ON public.local_pros FOR UPDATE TO authenticated USING (((owner_id IS NULL) OR (auth.uid() = owner_id))) WITH CHECK (((owner_id IS NULL) OR (auth.uid() = owner_id)));


--
-- Name: messages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

--
-- Name: push_subscriptions own_push_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY own_push_delete ON public.push_subscriptions FOR DELETE USING ((auth.uid() = user_id));


--
-- Name: push_subscriptions own_push_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY own_push_insert ON public.push_subscriptions FOR INSERT WITH CHECK ((auth.uid() = user_id));


--
-- Name: push_subscriptions own_push_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY own_push_select ON public.push_subscriptions FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: push_subscriptions own_push_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY own_push_update ON public.push_subscriptions FOR UPDATE USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));


--
-- Name: pro_claim_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pro_claim_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: pro_endorsements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pro_endorsements ENABLE ROW LEVEL SECURITY;

--
-- Name: pro_interactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pro_interactions ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: push_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: recurring_schedules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recurring_schedules ENABLE ROW LEVEL SECURITY;

--
-- Name: reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;

--
-- Name: rides; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;

--
-- Name: road_alert_votes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.road_alert_votes ENABLE ROW LEVEL SECURITY;

--
-- Name: road_alerts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.road_alerts ENABLE ROW LEVEL SECURITY;

--
-- Name: route_search_stats; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.route_search_stats ENABLE ROW LEVEL SECURITY;

--
-- Name: transit_stops; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.transit_stops ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--

\unrestrict NeaXvggV9O5oNJVQxWCIzf1IngdXJbifsddcngrqUWONYLIklfftMtpe4C5M1LB

