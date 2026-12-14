-- Olvasási visszajelzés a csevegésben ("Kézbesítve" / "Olvasva").
-- Minden résztvevőnek egy sora van egyeztetésenként: mikor nézte meg utoljára a beszélgetést.
create table if not exists public.agreement_reads (
  agreement_id uuid not null references public.agreements(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (agreement_id, user_id)
);

alter table public.agreement_reads enable row level security;

-- Olvasni a beszélgetés mindkét résztvevője tudja (így látja a másik "Olvasva" jelzését).
drop policy if exists "Participants can read agreement reads" on public.agreement_reads;
create policy "Participants can read agreement reads"
  on public.agreement_reads
  for select
  using (
    exists (
      select 1 from public.agreements a
      where a.id = agreement_reads.agreement_id
        and (a.requester_id = auth.uid() or a.helper_id = auth.uid())
    )
  );

-- Írni csak a saját sorát tudja, és csak a saját beszélgetésében.
drop policy if exists "Participants can insert own read" on public.agreement_reads;
create policy "Participants can insert own read"
  on public.agreement_reads
  for insert
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.agreements a
      where a.id = agreement_reads.agreement_id
        and (a.requester_id = auth.uid() or a.helper_id = auth.uid())
    )
  );

drop policy if exists "Participants can update own read" on public.agreement_reads;
create policy "Participants can update own read"
  on public.agreement_reads
  for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Az időpontot mindig a szerver órája adja, nem a telefoné.
create or replace function public.set_agreement_read_time()
returns trigger
language plpgsql
as $$
begin
  new.last_read_at := now();
  return new;
end;
$$;

drop trigger if exists trg_set_agreement_read_time on public.agreement_reads;
create trigger trg_set_agreement_read_time
  before insert or update on public.agreement_reads
  for each row
  execute function public.set_agreement_read_time();

grant select, insert, update on public.agreement_reads to authenticated;
