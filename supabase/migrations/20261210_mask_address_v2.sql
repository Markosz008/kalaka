-- A házszám-elrejtés javítása. A korábbi változat nem ismerte fel a "33/b.", "5/A", "5 A",
-- "3. 2. emelet" és "12 B épület" alakú házszámokat, a Geoapify pedig pont "33/b." formában adja vissza a címeket.
-- Az új szabály: minden vesszővel elválasztott részben, ha a házszám egy utcanév UTÁN áll,
-- a házszámtól a rész végéig mindent levág (emelet, ajtó, épület is). Az irányítószámot a rész elején megtartja.

create or replace function public.mask_public_address(p_addr text)
returns text
language plpgsql
immutable
as $$
declare
  v_parts text[];
  v_part text;
  v_out text[] := '{}';
  v_clean text;
begin
  if p_addr is null then
    return null;
  end if;

  v_parts := string_to_array(p_addr, ',');
  foreach v_part in array v_parts loop
    v_part := trim(v_part);
    -- házszám: betűket tartalmazó utcanév után álló szám, utána bármi (betűjel, /b, -43, emelet...)
    -- 1. lépés: az első szám, ami számot nem tartalmazó utcanév után áll ("Fő tér 3. 2. emelet" -> "Fő tér")
    v_clean := regexp_replace(v_part, '^([^0-9]*[[:alpha:]][^0-9]*?)\s+\d{1,4}(\s*[/-]\s*\d{0,4})?\s*[[:alpha:]]?(\s*[/.]\s*[[:alpha:]])?\.?(\s.*)?$', '\1');
    -- 2. lépés: számot tartalmazó utcanévnél ("11-es út 5") a rész végén álló házszám
    if v_clean = v_part then
      v_clean := regexp_replace(v_part, '^(.*[[:alpha:]].*)\s+\d{1,4}(\s*[/-]\s*\d{0,4})?\s*[[:alpha:]]?\.?$', '\1');
    end if;
    v_part := v_clean;
    v_part := trim(both ' .' from v_part) || case when v_part ~ '\.$' and v_part !~ '\d\.$' then '.' else '' end;
    -- egy önmagában álló házszám-rész (pl. "Fogoly utca, 5") eldobása
    if v_part ~ '^\d{1,4}\s*[[:alpha:]]?\.?$' and array_length(v_out, 1) is not null then
      continue;
    end if;
    if v_part <> '' then
      v_out := v_out || v_part;
    end if;
  end loop;

  v_clean := array_to_string(v_out, ', ');
  if v_clean = '' then
    return trim(p_addr);
  end if;
  return v_clean;
end;
$$;

-- A meglévő fuvarokon is lefuttatjuk (a trigger frissítéskor újra maszkol).
update public.rides
set origin_text = public.mask_public_address(origin_text),
    dest_text = public.mask_public_address(dest_text)
where origin_text ~ '\d' or dest_text ~ '\d';
