-- Kaláka állapotfelmérés, 2026-12-10. CSAK OLVAS, semmit nem módosít.
-- Futtasd a Supabase SQL-szerkesztőben; minden blokk egy külön táblázatot ad.

-- 1. Táblák, amelyeken NINCS bekapcsolva a sorszintű védelem (RLS). Üres eredmény = rendben.
select n.nspname as schema, c.relname as tabla
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname = 'public' and not c.relrowsecurity
  and c.relname not in ('spatial_ref_sys')
order by 2;

-- 2. Használat (aktiváció) felhasználónként, összesítve.
select
  count(*) as regisztralt,
  count(*) filter (where u.email_confirmed_at is not null) as megerositett,
  count(*) filter (where p.beta_approved) as beta_tag,
  count(*) filter (where exists (select 1 from rides r where r.user_id = u.id)) as fuvart_kiirt,
  count(*) filter (where exists (select 1 from favors f where f.user_id = u.id)) as kalakat_kert,
  count(*) filter (where exists (select 1 from agreements a where u.id in (a.requester_id, a.helper_id))) as egyeztetett,
  count(*) filter (where exists (select 1 from agreements a where u.id in (a.requester_id, a.helper_id) and a.status = 'completed')) as teljesitett,
  count(*) filter (where u.last_sign_in_at > now() - interval '3 days') as aktiv_3_napja
from auth.users u
left join public.profiles p on p.id = u.id;

-- 3. Megállapodások állapot szerint (hol akadnak el az egyeztetések?).
select status, count(*) from public.agreements group by status order by 2 desc;

-- 4. Értesítések: hány eszköz, és melyik kategóriára iratkoztak fel.
select
  count(*) as eszkoz,
  count(distinct user_id) as felhasznalo,
  count(*) filter (where categories && array['ride_offer']) as szabad_hely,
  count(*) filter (where categories && array['ride_ask']) as fuvarkeres,
  count(*) filter (where categories && array['traffic','transit','utility','local']) as radar
from public.push_subscriptions;

-- 5. Az utolsó 10 fuvar-értesítés eredménye (hány eszközre ment ki, hány hibázott).
select created_at, kind, push_result->>'targets' as cimzett, push_result->>'sent' as elkuldve,
       push_result->>'failed' as hibas
from public.rides
order by created_at desc
limit 10;

-- 6. Meghívókódok telítettsége.
select code, label, used_count, max_uses, round(100.0 * used_count / nullif(max_uses, 0)) as szazalek, is_active
from public.beta_invite_codes
order by created_at desc;

-- 7. A legnagyobb táblák mérete (a Supabase ingyenes keretében 500 MB az adatbázis).
select c.relname as tabla, pg_size_pretty(pg_total_relation_size(c.oid)) as meret, c.reltuples::bigint as becsult_sorok
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
order by pg_total_relation_size(c.oid) desc
limit 10;

-- 8. Pontos házszám a kiírt fuvarokban (ezt minden tag látja az API-n keresztül).
select count(*) filter (where origin_text ~ '\d') as indulas_hazszammal,
       count(*) filter (where dest_text ~ '\d') as cel_hazszammal,
       count(*) as osszes
from public.rides;
