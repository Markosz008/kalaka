-- Kaláka: ellenőrzi, hogy a 2026-12-07-i biztonsági javítások (p1–p4) élesben is lefutottak-e.
-- Csak olvas, semmit nem módosít. Futtatás: Supabase Dashboard → SQL Editor → Run.
-- Minden sornál az "ok" oszlopnak true-nak kell lennie. Ami false, azt a "reszlet" oszlop magyarázza.

with
fn as (
  select p.proname, pg_get_functiondef(p.oid) as def
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prokind in ('f', 'p')  -- a PostGIS aggregátumokra (pl. st_extent) a pg_get_functiondef hibát dob
    and p.proname in ('is_beta_member', 'protect_profile_columns', 'is_valid_radar_zone',
                      'submit_city_alert', 'vote_city_alert', 'verify_local_gps',
                      'get_my_invite_code', 'mask_public_address', 'is_admin_user',
                      'delete_my_account')
),
trg as (
  select t.tgname, c.relname
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and not t.tgisinternal
),
pol as (
  select tablename, policyname, permissive
  from pg_policies
  where schemaname = 'public'
),
beta_tables(t) as (
  values ('rides'), ('favors'), ('agreements'), ('messages'), ('kudos'), ('local_pros'),
         ('pro_endorsements'), ('pro_interactions'), ('pro_claim_requests'),
         ('road_alerts'), ('road_alert_votes')
),
checks as (
  -- p1: bétakapu
  select 1 as sorszam, 'is_beta_member kizárja a felfüggesztettet' as ellenorzes,
         exists (select 1 from fn where proname = 'is_beta_member' and def ilike '%is_suspended%') as ok,
         '' as reszlet
  union all
  select 2, 'profilvédő trigger védi a beta_approved / invited_by / invite_code mezőt',
         exists (select 1 from fn where proname = 'protect_profile_columns'
                   and def ilike '%beta_approved%' and def ilike '%invited_by%' and def ilike '%invite_code%')
         and exists (select 1 from trg where tgname = 'trg_protect_profile_columns' and relname = 'profiles'), ''
  union all
  select 3, 'radarzóna csak listából (is_valid_radar_zone)',
         exists (select 1 from fn where proname = 'is_valid_radar_zone'), ''
  union all
  select 4, 'riasztás beküldése és szavazás tagságot néz',
         exists (select 1 from fn where proname = 'submit_city_alert' and def ilike '%is_beta_member%')
         and exists (select 1 from fn where proname = 'vote_city_alert' and def ilike '%is_beta_member%'), ''
  union all
  select 5, 'verify_local_gps törölve',
         not exists (select 1 from fn where proname = 'verify_local_gps'), ''
  union all
  select 6, 'új road_alerts / road_alert_votes szabályok',
         exists (select 1 from pol where tablename = 'road_alerts' and policyname = 'Beta members can insert valid road alerts')
         and exists (select 1 from pol where tablename = 'road_alert_votes' and policyname = 'Beta members can read alert votes')
         and not exists (select 1 from pol where tablename = 'road_alert_votes' and policyname = 'Authenticated can read alert votes'), ''

  -- p2: saját meghívókód, megállapodások
  union all
  select 7, 'get_my_invite_code függvény létezik',
         exists (select 1 from fn where proname = 'get_my_invite_code'), ''
  union all
  select 8, 'megállapodás létrehozása csak tagnak',
         exists (select 1 from pol where tablename = 'agreements' and policyname = 'Beta members can create valid agreements')
         and not exists (select 1 from pol where tablename = 'agreements' and policyname in ('Users can create agreements', 'Users can create valid agreements')), ''

  -- p3: oszlopszintű olvasás a profilokon
  union all
  select 9, 'invite_code más tagnak nem olvasható',
         not has_column_privilege('authenticated', 'public.profiles', 'invite_code', 'SELECT'), ''
  union all
  select 10, 'kijelentkezett látogató nem olvas profilt',
         not has_table_privilege('anon', 'public.profiles', 'SELECT')
         and not has_column_privilege('anon', 'public.profiles', 'display_name', 'SELECT'), ''

  -- p4: adatvédelem, push, szigorító bétaszabály
  union all
  select 11, 'út címeinek maszkolása és koordináta-kerekítés trigger',
         exists (select 1 from fn where proname = 'mask_public_address')
         and exists (select 1 from trg where tgname = 'trg_sanitize_ride_privacy' and relname = 'rides'), ''
  union all
  select 12, 'meglévő utak koordinátái kerekítve (~200 m)',
         not exists (select 1 from public.rides
                     where (origin_lat is not null and abs(origin_lat * 500 - round((origin_lat * 500)::numeric)::double precision) > 1e-6)
                        or (dest_lat   is not null and abs(dest_lat   * 500 - round((dest_lat   * 500)::numeric)::double precision) > 1e-6)),
         (select count(*) || ' út nincs kerekítve' from public.rides
          where (origin_lat is not null and abs(origin_lat * 500 - round((origin_lat * 500)::numeric)::double precision) > 1e-6)
             or (dest_lat   is not null and abs(dest_lat   * 500 - round((dest_lat   * 500)::numeric)::double precision) > 1e-6))
  union all
  select 13, 'üzenetenként egyszeri értesítés (messages.notified_at + védő trigger)',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'messages' and column_name = 'notified_at')
         and exists (select 1 from trg where tgname = 'trg_protect_message_notified_at' and relname = 'messages'), ''
  union all
  select 14, 'e-mail értesítés kikapcsolható (profiles.email_notifications_enabled)',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'profiles' and column_name = 'email_notifications_enabled'), ''
  union all
  select 15, 'szívszám törléskor is újraszámolódik',
         exists (select 1 from trg where tgname = 'trg_sync_profile_hearts_on_kudos' and relname = 'kudos'), ''
  union all
  select 16, 'szigorító "Require beta member" szabály mind a 11 táblán',
         not exists (select 1 from beta_tables b
                     where not exists (select 1 from pol
                                       where tablename = b.t and policyname = 'Require beta member'
                                         and permissive = 'RESTRICTIVE')),
         coalesce((select 'hiányzik: ' || string_agg(b.t, ', ') from beta_tables b
                   where not exists (select 1 from pol
                                     where tablename = b.t and policyname = 'Require beta member'
                                       and permissive = 'RESTRICTIVE')), '')
  union all
  select 17, 'admin-ellenőrző és fióktörlő függvény létezik',
         exists (select 1 from fn where proname = 'is_admin_user')
         and exists (select 1 from fn where proname = 'delete_my_account'), ''

  -- általános: RLS mindenhol
  union all
  select 18, 'RLS be van kapcsolva minden public táblán',
         not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                     where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
         coalesce((select 'RLS nélkül: ' || string_agg(c.relname, ', ')
                   from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity), '')
)
select sorszam, ellenorzes, ok, reszlet
from checks
order by ok, sorszam;
