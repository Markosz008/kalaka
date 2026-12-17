-- "Olvasva" jelzés élőben: az agreement_reads változásai menjenek a Realtime-on is.
-- (A sor-szintű védelem marad: csak az egyeztetés két résztvevője látja.)
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'agreement_reads'
  ) then
    alter publication supabase_realtime add table public.agreement_reads;
  end if;
end $$;
