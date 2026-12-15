-- Esti e-mail összefoglaló: ki kér belőle, a leiratkozó kód, és ki kapott már ma.
-- A küldő (Cloudflare függvény) a service role kulccsal ír bele; a tag csak a saját sorát látja és állíthatja.

create table if not exists public.email_digest_prefs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default true,
  unsub_token uuid not null default gen_random_uuid() unique,
  last_sent_on date,
  updated_at timestamptz not null default now()
);

alter table public.email_digest_prefs enable row level security;

drop policy if exists "Own digest prefs read" on public.email_digest_prefs;
create policy "Own digest prefs read"
  on public.email_digest_prefs for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "Own digest prefs update" on public.email_digest_prefs;
create policy "Own digest prefs update"
  on public.email_digest_prefs for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

revoke all on public.email_digest_prefs from anon;
grant select on public.email_digest_prefs to authenticated;
grant update (enabled, updated_at) on public.email_digest_prefs to authenticated;
