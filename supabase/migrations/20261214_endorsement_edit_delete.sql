-- Ajánlás szerkesztése és törlése.
-- Szerkeszteni a beküldéstől számított 7 napig lehet, csak a szöveget és a címkéket.
-- Az első 15 percben javított ajánlás (elírás) nem kap "szerkesztve" jelölést.
-- Törölni bármikor lehet, de ugyanarról a szakiról utána nem lehet újra ajánlást írni.

alter table public.pro_endorsements
  add column if not exists edited_at timestamptz;

-- Törölt ajánlások nyilvántartása, hogy ne lehessen újrakezdeni.
create table if not exists public.pro_endorsement_deletions (
  pro_id uuid not null references public.local_pros(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  deleted_at timestamptz not null default now(),
  primary key (pro_id, user_id)
);
alter table public.pro_endorsement_deletions enable row level security;
-- Írni csak a szerver tud; olvasni mindenki csak a sajátját (hogy az app ne kínálja fel újra az ajánlásírást).
drop policy if exists "Users can read own endorsement deletions" on public.pro_endorsement_deletions;
create policy "Users can read own endorsement deletions"
  on public.pro_endorsement_deletions
  for select
  to authenticated
  using (user_id = auth.uid());
grant select on public.pro_endorsement_deletions to authenticated;

-- Szerkesztés: csak a saját ajánlás, csak 7 napon belül.
drop policy if exists "Users can edit own recent endorsement" on public.pro_endorsements;
create policy "Users can edit own recent endorsement"
  on public.pro_endorsements
  for update
  to authenticated
  using (user_id = auth.uid() and created_at > now() - interval '7 days')
  with check (user_id = auth.uid());

-- Törlés: a saját ajánlás, bármikor.
drop policy if exists "Users can delete own endorsement" on public.pro_endorsements;
create policy "Users can delete own endorsement"
  on public.pro_endorsements
  for delete
  to authenticated
  using (user_id = auth.uid());

grant update, delete on public.pro_endorsements to authenticated;

-- Szerkesztéskor csak a szöveg és a címkék változhatnak; a "szerkesztve" jelölést a szerver adja.
create or replace function public.guard_endorsement_update()
returns trigger
language plpgsql
as $$
begin
  new.pro_id := old.pro_id;
  new.user_id := old.user_id;
  new.created_at := old.created_at;
  if (new.comment is distinct from old.comment or new.tags is distinct from old.tags)
     and now() - old.created_at > interval '15 minutes' then
    new.edited_at := now();
  else
    new.edited_at := old.edited_at;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_endorsement_update on public.pro_endorsements;
create trigger trg_guard_endorsement_update
  before update on public.pro_endorsements
  for each row
  execute function public.guard_endorsement_update();

-- Törléskor feljegyezzük, hogy erről a szakiról már nem írhat újat.
create or replace function public.record_endorsement_deletion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.pro_endorsement_deletions (pro_id, user_id)
  values (old.pro_id, old.user_id)
  on conflict do nothing;
  return old;
end;
$$;

drop trigger if exists trg_record_endorsement_deletion on public.pro_endorsements;
create trigger trg_record_endorsement_deletion
  after delete on public.pro_endorsements
  for each row
  execute function public.record_endorsement_deletion();

-- Új ajánlásnál: aki már törölt egyet erről a szakiról, nem írhat újat.
create or replace function public.block_endorsement_after_deletion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.pro_endorsement_deletions d
    where d.pro_id = new.pro_id and d.user_id = new.user_id
  ) then
    raise exception 'Erről a szakiról már töröltél egy ajánlást, újat nem írhatsz.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_block_endorsement_after_deletion on public.pro_endorsements;
create trigger trg_block_endorsement_after_deletion
  before insert on public.pro_endorsements
  for each row
  execute function public.block_endorsement_after_deletion();
