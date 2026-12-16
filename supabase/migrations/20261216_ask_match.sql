-- "Útba eshet": új fuvarkérésnél a közelből (1,5 km) korábban induló sofőröknek szólunk.
-- Napló: ki kapott már szólást melyik kérésről (dupla küldés ellen, és a napi egy-limithez).

create table if not exists public.ask_match_log (
  ride_id uuid not null references public.rides(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  channel text not null check (channel in ('push', 'email')),
  sent_at timestamptz not null default now(),
  primary key (ride_id, user_id)
);
alter table public.ask_match_log enable row level security;
revoke all on public.ask_match_log from anon, authenticated;

-- Jelöltek: az elmúlt 60 napban a kérés kiindulópontjától 1,5 km-en belülről fuvart kínáló tagok,
-- a legközelebbiek elöl, legfeljebb 8 fő; aki az elmúlt 20 órában már kapott ilyet, kimarad.
create or replace function public.ask_match_candidates(p_ride_id uuid)
returns table (user_id uuid, display_name text, distance_m integer, email_ok boolean)
language sql
stable
security definer
set search_path = public, extensions
as $$
  with ask as (
    select id, user_id, origin_geom from public.rides where id = p_ride_id and kind = 'ask'
  ),
  offers as (
    select r.user_id, min(st_distance(r.origin_geom, ask.origin_geom)) as d
      from public.rides r, ask
     where r.kind = 'offer'
       and r.user_id <> ask.user_id
       and r.created_at > now() - interval '60 days'
       and st_dwithin(r.origin_geom, ask.origin_geom, 1500)
     group by r.user_id
  )
  select o.user_id, p.display_name, round(o.d)::int,
         (p.email_notifications_enabled is not false and coalesce(dp.enabled, true))
    from offers o
    join public.profiles p on p.id = o.user_id
    left join public.email_digest_prefs dp on dp.user_id = o.user_id
   where p.beta_approved and not p.is_suspended
     and not exists (
       select 1 from public.ask_match_log l
        where l.user_id = o.user_id and l.sent_at > now() - interval '20 hours'
     )
   order by o.d
   limit 8;
$$;

revoke all on function public.ask_match_candidates(uuid) from public, anon, authenticated;
grant execute on function public.ask_match_candidates(uuid) to service_role;
