-- Megállapodást csak a hirdetés gazdájával lehet nyitni, a valós szereposztásban.
-- Eddig bármely tag nyithatott megállapodást bárki más útjára tetszőleges "másik féllel",
-- majd a státuszt 'agreed' / 'arrived' értékre állítva lenullázhatta a szabad helyeket,
-- vagy lezárhatta (eltüntethette) a más által kiírt utat.
--
-- A feltételek pontosan követik a kliens logikáját (src/hooks/useAgreementActions.js):
--   fuvar, kind='offer': requester = én (utas),      helper = az út gazdája (sofőr)
--   fuvar, kind='ask':   requester = az út gazdája,  helper = én (sofőr)
--   szívesség:           requester = én,             helper = a szívesség gazdája
--   szaki:               requester = én,             helper = a szaki gazdája (vagy null)
-- A meglévő megállapodásokat nem érinti, csak az újak létrehozását.

begin;

drop policy if exists "Beta members can create valid agreements" on public.agreements;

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
      -- fuvar
      (
        ride_id is not null and favor_id is null and pro_id is null
        and exists (
          select 1 from public.rides r
          where r.id = agreements.ride_id
            and r.user_id <> auth.uid()
            and (
              (r.kind = 'offer' and agreements.helper_id = r.user_id and agreements.requester_id = auth.uid())
              or
              (r.kind = 'ask' and agreements.requester_id = r.user_id and agreements.helper_id = auth.uid())
            )
        )
      )
      or
      -- szívesség
      (
        favor_id is not null and ride_id is null and pro_id is null
        and requester_id = auth.uid()
        and exists (
          select 1
          from public.favors f
          join public.profiles req on req.id = agreements.requester_id
          where f.id = agreements.favor_id
            and agreements.helper_id = f.user_id
            and coalesce(req.favor_hearts, 0) >= coalesce(f.min_favor_hearts, 0)
        )
      )
      or
      -- szaki
      (
        pro_id is not null and ride_id is null and favor_id is null
        and requester_id = auth.uid()
        and exists (
          select 1 from public.local_pros lp
          where lp.id = agreements.pro_id
            and agreements.helper_id is not distinct from lp.owner_id
        )
      )
    )
  );

commit;
