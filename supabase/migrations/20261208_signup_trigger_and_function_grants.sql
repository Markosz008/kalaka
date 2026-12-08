-- 1) A regisztrációs trigger (on_auth_user_created → handle_new_auth_user) ne buktathassa el a regisztrációt.
--    Eddig a Google-névből vagy az e-mail eleje alapján képzett megjelenő név
--    - ha már foglalt volt (egyedi index, kis/nagybetű nélkül), vagy
--    - ha 2 karakternél rövidebb / 50-nél hosszabb volt (profiles_display_name_check),
--    akkor a trigger hibát dobott, és az egész regisztráció elbukott
--    ("Database error saving new user"). Ez főleg Google-belépésnél fordulhat elő,
--    ahol a név foglaltságát előre senki nem ellenőrzi.
--    Mostantól foglalt név esetén rövid utótagot kap (pl. "Kovács Anna K7F"),
--    a hosszát pedig a megengedett tartományba igazítjuk.

begin;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  v_base text;
  v_name text;
  v_zone text := coalesce(nullif(trim(new.raw_user_meta_data->>'zone'), ''), 'Pismány');
  v_try int := 0;
begin
  v_base := coalesce(
    nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(new.raw_user_meta_data->>'name'), ''),
    nullif(trim(split_part(coalesce(new.email, ''), '@', 1)), ''),
    'Szomszéd'
  );
  v_base := left(v_base, 45);           -- helyet hagyunk az utótagnak (max. 50)
  if char_length(trim(v_base)) < 2 then
    v_base := 'Szomszéd';
  end if;
  v_name := v_base;

  loop
    begin
      insert into public.profiles (id, display_name, zone)
      values (new.id, v_name, v_zone)
      on conflict (id) do nothing;
      return new;
    exception when unique_violation then
      v_try := v_try + 1;
      if v_try > 8 then
        raise;  -- gyakorlatilag nem fordulhat elő
      end if;
      v_name := v_base || ' ' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 3));
    end;
  end loop;
end;
$$;

-- 2) Kijelentkezett (anon) látogató ne hívhassa azokat a kiemelt jogú függvényeket,
--    amelyekre csak bejelentkezve van szükség. Mindegyik ellenőrzi belül is a bejelentkezést,
--    ez csak egy plusz réteg. Szándékosan NEM vonjuk vissza az anon jogot:
--      validate_beta_invite, is_display_name_available  – a regisztrációs űrlap belépés előtt hívja
--      is_beta_member, get_city_heart_stats              – szabályok / nyitóoldal használja
-- A Supabase alapból a PUBLIC szerepnek ad futtatási jogot, ezért onnan is el kell venni.
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated, service_role;
revoke execute on function public.get_my_invite_code() from public, anon;
grant execute on function public.get_my_invite_code() to authenticated, service_role;
revoke execute on function public.increment_route_search(text) from public, anon;
grant execute on function public.increment_route_search(text) to authenticated, service_role;
revoke execute on function public.is_admin_user() from public, anon;
grant execute on function public.is_admin_user() to authenticated, service_role;
revoke execute on function public.review_pro_claim(uuid, boolean) from public, anon;
grant execute on function public.review_pro_claim(uuid, boolean) to authenticated, service_role;
revoke execute on function public.submit_city_alert(text, text, text, text) from public, anon;
grant execute on function public.submit_city_alert(text, text, text, text) to authenticated, service_role;
revoke execute on function public.vote_city_alert(uuid, text, text) from public, anon;
grant execute on function public.vote_city_alert(uuid, text, text) to authenticated, service_role;

commit;
