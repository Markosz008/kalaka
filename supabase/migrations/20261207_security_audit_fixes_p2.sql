begin;

create or replace function public.get_my_invite_code()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
begin
  if v_uid is null then
    raise exception 'Bejelentkezés szükséges';
  end if;

  if not public.is_beta_member() then
    return null;
  end if;

  select invite_code into v_code
  from public.profiles
  where id = v_uid;

  return v_code;
end;
$$;

revoke all on function public.get_my_invite_code() from public;
grant execute on function public.get_my_invite_code() to authenticated;

create or replace function public.guard_agreement_update()
returns trigger language plpgsql as $$
declare
  v_is_admin boolean := false;
begin
  if current_user = 'authenticated' then
    select coalesce(is_admin, false) into v_is_admin
    from public.profiles
    where id = auth.uid();

    if new.requester_id is distinct from old.requester_id
       or new.helper_id is distinct from old.helper_id
       or new.ride_id is distinct from old.ride_id
       or new.favor_id is distinct from old.favor_id
       or new.pro_id is distinct from old.pro_id then
      raise exception 'A megállapodás résztvevői nem módosíthatók';
    end if;

    if new.requester_agreed is distinct from old.requester_agreed
       and auth.uid() is distinct from old.requester_id then
      raise exception 'Ezt csak a kérő erősítheti meg';
    end if;

    if new.helper_agreed is distinct from old.helper_agreed
       and auth.uid() is distinct from old.helper_id then
      raise exception 'Ezt csak a segítő erősítheti meg';
    end if;

    if new.status = 'completed' and old.status is distinct from new.status
       and auth.uid() is distinct from old.requester_id then
      raise exception 'A teljesítést csak a kérő zárhatja le';
    end if;

    if (new.driver_lat is distinct from old.driver_lat
        or new.driver_lng is distinct from old.driver_lng
        or new.driver_updated_at is distinct from old.driver_updated_at)
       and auth.uid() is distinct from old.helper_id
       and not v_is_admin then
      raise exception 'A sofőr élő pozícióját csak a sofőr frissítheti';
    end if;
  end if;
  return new;
end $$;

drop policy if exists "Users can create agreements" on public.agreements;
drop policy if exists "Users can create valid agreements" on public.agreements;

create policy "Beta members can create valid agreements"
  on public.agreements
  for insert
  to authenticated
  with check (
    public.is_beta_member()
    and ((auth.uid() = requester_id) or (auth.uid() = helper_id))
    and coalesce(requester_id, '00000000-0000-0000-0000-000000000000'::uuid)
        <> coalesce(helper_id, '00000000-0000-0000-0000-000000000000'::uuid)
    and status = 'chatting'
    and coalesce(requester_agreed, false) = false
    and coalesce(helper_agreed, false) = false
    and completed_at is null
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and coalesce(p.is_suspended, false) = false
    )
    and (
      favor_id is null
      or exists (
        select 1
        from public.favors f
        join public.profiles req on req.id = agreements.requester_id
        where f.id = agreements.favor_id
          and coalesce(req.favor_hearts, 0) >= coalesce(f.min_favor_hearts, 0)
      )
    )
  );

commit;
