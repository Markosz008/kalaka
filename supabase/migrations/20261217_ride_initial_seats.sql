-- Férőhely-számolás javítása.
-- Hiba: az app sosem töltötte ki az initial_seats-et, ezért a szerver a már csökkentett
-- "seats" értékből vonta le újra az elfogadott utasokat: minden egyeztetés-változásnál
-- tovább fogyott a hely, és egy 3 helyes út 1 utassal is "betelhetett".

-- 1) Új útnál az eredeti férőhely mindig elmentődik; ha a tulaj módosítja,
--    a szabad helyek az elfogadott utasok levonásával újraszámolódnak.
create or replace function public.set_ride_initial_seats()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_accepted integer;
begin
  if tg_op = 'INSERT' then
    new.initial_seats := greatest(coalesce(new.initial_seats, new.seats, 1), 1);
    return new;
  end if;

  if new.initial_seats is distinct from old.initial_seats then
    new.initial_seats := greatest(coalesce(new.initial_seats, 1), 1);
    select count(*) into v_accepted
      from public.agreements
     where ride_id = new.id
       and status in ('agreed', 'started', 'arrived', 'completed')
       and (not new.is_recurring or created_at::date = current_date);
    new.seats := greatest(0, new.initial_seats - v_accepted);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_set_ride_initial_seats on public.rides;
create trigger trg_set_ride_initial_seats
  before insert or update of initial_seats on public.rides
  for each row execute function public.set_ride_initial_seats();

-- 2) Meglévő utak: az eredeti férőhely = mostani szabad hely + elfogadott utasok
--    (a már elcsúszott értéket pontosan nem lehet visszaállítani; ez a legjobb közelítés).
update public.rides r
   set initial_seats = greatest(r.seats + (
         select count(*) from public.agreements a
          where a.ride_id = r.id
            and a.status in ('agreed', 'started', 'arrived', 'completed')
            and (not r.is_recurring or a.created_at::date = current_date)
       ), 1)
 where r.initial_seats is null;

-- Ellenőrzés: élő utak eredeti és szabad helyei
select r.kind, r.origin_text, r.dest_text, p.display_name, r.initial_seats, r.seats, r.status
  from public.rides r join public.profiles p on p.id = r.user_id
 where r.expires_at > now()
 order by r.created_at desc;
