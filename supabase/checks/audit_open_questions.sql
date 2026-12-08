-- Kaláka audit, 2026-12-08: a repóból nem látható beállítások lekérdezése.
-- Csak olvas. Futtatás: Supabase Dashboard → SQL Editor → Run, az eredményt egyben küldd el.

select 'auth_trigger' as tipus,
       t.tgname::text as nev,
       pg_get_triggerdef(t.oid) as reszlet
from pg_trigger t
where t.tgrelid = 'auth.users'::regclass
  and not t.tgisinternal

union all

select 'definer_fn',
       p.proname::text,
       'anon:' || has_function_privilege('anon', p.oid, 'EXECUTE')
       || ' authenticated:' || has_function_privilege('authenticated', p.oid, 'EXECUTE')
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.prosecdef

union all

select 'storage_policy',
       policyname::text,
       cmd || ' ' || array_to_string(roles, ',')
       || ' USING ' || coalesce(qual, '-')
       || ' CHECK ' || coalesce(with_check, '-')
from pg_policies
where schemaname = 'storage'

union all

select 'bucket',
       id::text,
       'public:' || public
       || ' limit:' || coalesce(file_size_limit::text, '-')
       || ' mime:' || coalesce(array_to_string(allowed_mime_types, ','), '-')
from storage.buckets

union all

select 'profiles_unread_cols',
       c.column_name::text,
       'authenticated olvashatja: ' || has_column_privilege('authenticated', 'public.profiles', c.column_name, 'SELECT')
from information_schema.columns c
where c.table_schema = 'public' and c.table_name = 'profiles'

order by 1, 2;
