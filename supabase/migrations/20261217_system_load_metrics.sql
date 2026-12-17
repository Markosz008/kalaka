-- Terhelés-mérő a riasztáshoz: hány felhasználó figyel élőben, mekkora az adatbázis,
-- hány adatbázis-kapcsolat él. Csak a szerver (service_role) hívhatja, a tagok nem.
create or replace function public.system_load_metrics()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rt_users integer := null;
  v_rt_subs integer := null;
begin
  -- Élő (Realtime) feliratkozások: egy nyitott app több táblát is figyel, ezért a
  -- felhasználók száma a különböző bejelentkezett azonosítók száma.
  if to_regclass('realtime.subscription') is not null then
    execute $q$
      select count(distinct (claims ->> 'sub')), count(*)
        from realtime.subscription
    $q$ into v_rt_users, v_rt_subs;
  end if;

  return jsonb_build_object(
    'realtime_users', v_rt_users,
    'realtime_subscriptions', v_rt_subs,
    'db_size_mb', round(pg_database_size(current_database()) / 1024.0 / 1024.0),
    'connections', (select count(*) from pg_stat_activity where datname = current_database()),
    'max_connections', current_setting('max_connections')::int,
    'measured_at', now()
  );
end;
$$;

revoke all on function public.system_load_metrics() from public, anon, authenticated;
grant execute on function public.system_load_metrics() to service_role;

-- Próba: így néz ki most
select public.system_load_metrics();
