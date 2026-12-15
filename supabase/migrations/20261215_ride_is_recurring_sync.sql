-- Ismétlődő fuvarok: az is_recurring mezőt a szerver állítja be,
-- mert az app az ismétlődést a megjegyzésben ("[Rendszeres: ...]") jelöli.

create or replace function public.sync_ride_is_recurring()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.is_recurring := (
    coalesce(new.note, '') like '[Rendszeres:%'
    or new.schedule_label is not null
    or new.recurring_id is not null
  );
  return new;
end;
$$;

drop trigger if exists trg_sync_ride_is_recurring on public.rides;
create trigger trg_sync_ride_is_recurring
  before insert or update of note, schedule_label, recurring_id, is_recurring
  on public.rides
  for each row execute function public.sync_ride_is_recurring();

-- A meglévő utak javítása
update public.rides
   set is_recurring = true
 where not is_recurring
   and (coalesce(note, '') like '[Rendszeres:%'
        or schedule_label is not null
        or recurring_id is not null);
