-- Városi Radar: a jelzés közelítő helye (térképhez).
-- Szándékosan durvított pont (~200 m-es rács), hogy ne derüljön ki senki pontos címe.
-- Csak a bejelentő állíthatja be, egyszer, a létrehozás utáni 5 percben, és csak Szentendre környékére.

alter table public.road_alerts
  add column if not exists lat double precision,
  add column if not exists lng double precision;

create or replace function public.set_city_alert_location(
  p_alert_id uuid,
  p_lat double precision,
  p_lng double precision
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.is_beta_member() then
    return false;
  end if;
  if p_lat is null or p_lng is null
     or p_lat not between 47.60 and 47.76
     or p_lng not between 18.97 and 19.14 then
    return false;
  end if;

  update public.road_alerts
     set lat = round((p_lat / 0.002)::numeric) * 0.002,
         lng = round((p_lng / 0.002)::numeric) * 0.002
   where id = p_alert_id
     and reporter_id = v_uid
     and lat is null
     and created_at > now() - interval '5 minutes';

  return found;
end;
$$;

revoke all on function public.set_city_alert_location(uuid, double precision, double precision) from public, anon;
grant execute on function public.set_city_alert_location(uuid, double precision, double precision) to authenticated;
