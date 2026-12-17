-- Városi Radar: a lejárt jelzés nem tűnik el azonnal, hanem 60 percig "elhalványulva" látszik,
-- és egy megerősítéssel visszaéleszthető. A súlyos forgalmi és HÉV-jelzések 90 percig élnek.

-- 1) Láthatóság: a lejárat után még 60 percig olvasható (a kliens jelöli elhalványultnak).
drop policy if exists "Road alerts viewable by beta members" on public.road_alerts;
create policy "Road alerts viewable by beta members"
  on public.road_alerts for select to authenticated
  using (expires_at > now() - interval '60 minutes' and public.is_beta_member());

-- 2) Súlyos forgalmi / HÉV-jelzés legalább 90 percig él az utolsó megerősítéstől.
--    A lezárás (expires_at = most) érintetlen marad.
create or replace function public.extend_danger_alert_ttl()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status_level = 'danger'
     and new.category in ('traffic', 'transit')
     and new.expires_at > now() + interval '1 minute' then
    new.expires_at := greatest(new.expires_at, coalesce(new.last_confirmed_at, now()) + interval '90 minutes');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_extend_danger_alert_ttl on public.road_alerts;
create trigger trg_extend_danger_alert_ttl
  before insert or update on public.road_alerts
  for each row execute function public.extend_danger_alert_ttl();

-- 3) Szavazás elhalványult jelzésre: ha az elmúlt 60 percben járt le és senki nem mondta,
--    hogy megoldódott, előbb visszaélesztjük, utána a szokásos szavazás fut le.
create or replace function public.vote_city_alert_revive(
  p_alert_id uuid,
  p_vote text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_beta_member() then
    raise exception 'Bejelentkezés szükséges';
  end if;

  update public.road_alerts
     set expires_at = now() + interval '2 minutes'
   where id = p_alert_id
     and expires_at <= now()
     and expires_at > now() - interval '60 minutes'
     and clear_count = 0;

  return public.vote_city_alert(p_alert_id, p_vote, p_note);
end;
$$;

revoke all on function public.vote_city_alert_revive(uuid, text, text) from public, anon;
grant execute on function public.vote_city_alert_revive(uuid, text, text) to authenticated;
