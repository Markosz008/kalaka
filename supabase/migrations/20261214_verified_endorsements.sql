-- Hiteles ajánlások: "Igazolt munka" jelölés.
-- Egy ajánlás akkor igazolt, ha a Kalákán lezárt munka áll mögötte: a szaki megnyomta
-- az "Elvállaltam", a megrendelő az "Elkészült, ajánlom" gombot. Ezt mindig a szerver
-- dönti el, a telefonról nem lehet beállítani.

alter table public.pro_endorsements
  add column if not exists verified boolean not null default false;

alter table public.local_pros
  add column if not exists verified_endorsement_count integer not null default 0;

-- 1) Új ajánlásnál a szerver nézi meg, van-e mögötte lezárt munka.
create or replace function public.set_endorsement_verified()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.verified := exists (
    select 1 from public.agreements a
    where a.pro_id = new.pro_id
      and a.requester_id = new.user_id
      and a.status = 'completed'
  );
  return new;
end;
$$;

drop trigger if exists trg_set_endorsement_verified on public.pro_endorsements;
create trigger trg_set_endorsement_verified
  before insert or update on public.pro_endorsements
  for each row
  execute function public.set_endorsement_verified();

-- 2) Ha egy szakis munka később zárul le, a már megírt ajánlás is igazolttá válik.
create or replace function public.verify_endorsement_on_completion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.pro_id is not null
     and new.status = 'completed'
     and old.status is distinct from 'completed' then
    update public.pro_endorsements
       set verified = true
     where pro_id = new.pro_id
       and user_id = new.requester_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_verify_endorsement_on_completion on public.agreements;
create trigger trg_verify_endorsement_on_completion
  after update on public.agreements
  for each row
  execute function public.verify_endorsement_on_completion();

-- 3) A számlálók: összes ajánlás és igazolt ajánlás.
create or replace function public.sync_pro_endorsement_count()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  target_id uuid := coalesce(new.pro_id, old.pro_id);
begin
  update public.local_pros lp
     set endorsement_count = (select count(*) from public.pro_endorsements e where e.pro_id = lp.id),
         verified_endorsement_count = (
           select count(*) from public.pro_endorsements e where e.pro_id = lp.id and e.verified
         )
   where lp.id = target_id;
  return null;
end;
$$;

drop trigger if exists trg_sync_pro_endorsement_count on public.pro_endorsements;
create trigger trg_sync_pro_endorsement_count
  after insert or update or delete on public.pro_endorsements
  for each row
  execute function public.sync_pro_endorsement_count();

-- 4) A meglévő ajánlások besorolása és a számlálók frissítése.
update public.pro_endorsements e
   set verified = exists (
     select 1 from public.agreements a
     where a.pro_id = e.pro_id and a.requester_id = e.user_id and a.status = 'completed'
   );

update public.local_pros lp
   set endorsement_count = (select count(*) from public.pro_endorsements e where e.pro_id = lp.id),
       verified_endorsement_count = (
         select count(*) from public.pro_endorsements e where e.pro_id = lp.id and e.verified
       );
